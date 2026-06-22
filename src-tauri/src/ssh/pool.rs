//! Connection pool (plan W3, ≙ Swift `ConnectionPool`).
//!
//! ONE owning Tokio task per `(host, port, user)` connection. That task is the
//! sole owner of the russh [`Handle`] (one handshake, one auth ladder). Opening a
//! pane is *not* a new connection: it is a new `channel_open_session` on the
//! SHARED handle, requested from the owning task over a bounded mpsc with a
//! oneshot reply. This is the single-owner invariant from plan risk #5 — the
//! `Handle` is never cloned or moved between tasks, so two panes can never race on
//! it; every channel/disconnect op funnels through the owning task.
//!
//! Liveness = the owning task's exit (replaces the Mac `isDead` flag). When the
//! transport drops (russh `Handle` closed) or every requester is gone, the task
//! exits, drops the `Handle`, and removes its own entry from the pool — so the
//! NEXT `open_pane` for that key reconnects fresh (dead-connection eviction, plan
//! W3 AC4). Sibling channels already opened on a still-live connection are
//! unaffected by one pane closing (≙ `SSHChannel.close`, plan W3 AC3): they live
//! on their own russh `Channel`, owned by their own `SshSession` driver task.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use russh::client::{Handle, Msg};
use russh::Channel;
use tokio::sync::{mpsc, oneshot};

use super::connection::{self, AuthParams};
use super::handler::ClientHandler;
use crate::hostkey::known_hosts::KnownHostsStore;

/// Identity of a pooled connection: same host+port+user share one russh `Handle`.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct ConnectionKey {
    pub host: String,
    pub port: u16,
    pub username: String,
}

/// A request to the connection's owning task. The only way to touch the `Handle`.
enum ConnReq {
    /// Open a new session channel on the shared connection (one per pane).
    OpenSession {
        reply: oneshot::Sender<Result<Channel<Msg>, russh::Error>>,
    },
}

/// A live pooled connection — just the command sender to its owning task and the
/// key it occupies, so the task can evict itself on exit.
struct PooledConnection {
    tx: mpsc::Sender<ConnReq>,
}

/// The connection pool. Keyed by `(host, port, user)`; one `PooledConnection`
/// (hence one owning task, one `Handle`) per key. Cloneable handle to shared
/// state so `AppState` can hold it and the commands layer can open panes.
#[derive(Clone)]
pub struct ConnectionPool {
    inner: Arc<Mutex<HashMap<ConnectionKey, PooledConnection>>>,
}

impl ConnectionPool {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Opens a session channel for a pane on the shared connection for this
    /// `(host, port, user)`, connecting (handshake + TOFU + auth) only if no live
    /// connection exists yet. Subsequent panes to the same key reuse the handle.
    ///
    /// `store` is the shared TOFU host-key store; `auth` is used only on the first
    /// (connecting) call for a key — reused channels need no re-auth.
    pub async fn open_pane(
        &self,
        host: &str,
        port: u16,
        username: &str,
        auth: AuthParams,
        store: Arc<Mutex<KnownHostsStore>>,
    ) -> anyhow::Result<Channel<Msg>> {
        let key = ConnectionKey {
            host: host.to_string(),
            port,
            username: username.to_string(),
        };

        // Fast path: reuse a live connection. A request channel that has been
        // closed (owning task exited) is treated as dead and evicted below.
        if let Some(tx) = self.live_sender(&key) {
            match Self::request_channel(&tx).await {
                Ok(ch) => return Ok(ch),
                // The owning task is gone (transport dropped). Evict and fall
                // through to a fresh connect — the dead-connection path (AC4).
                Err(_) => self.evict(&key),
            }
        }

        // Slow path: establish a fresh connection and spawn its owning task.
        let handle = connection::connect(host, port, username, auth, store).await?;
        let tx = self.spawn_owner(key.clone(), handle);

        // Open the first pane's channel on the just-connected handle.
        Self::request_channel(&tx)
            .await
            .map_err(|e| anyhow::anyhow!("open channel on fresh connection failed: {e}"))
    }

    /// The request sender for a key, but only if its owning task is still alive.
    fn live_sender(&self, key: &ConnectionKey) -> Option<mpsc::Sender<ConnReq>> {
        let map = self.inner.lock().unwrap();
        map.get(key).and_then(|c| {
            if c.tx.is_closed() {
                None
            } else {
                Some(c.tx.clone())
            }
        })
    }

    /// Removes a key's entry (dead-connection eviction). Idempotent.
    fn evict(&self, key: &ConnectionKey) {
        self.inner.lock().unwrap().remove(key);
    }

    /// Asks the owning task to open a session channel and awaits the reply.
    async fn request_channel(
        tx: &mpsc::Sender<ConnReq>,
    ) -> anyhow::Result<Channel<Msg>> {
        let (reply, rx) = oneshot::channel();
        tx.send(ConnReq::OpenSession { reply })
            .await
            .map_err(|_| anyhow::anyhow!("connection owning task is gone"))?;
        let result = rx
            .await
            .map_err(|_| anyhow::anyhow!("connection owning task dropped the reply"))?;
        result.map_err(|e| anyhow::anyhow!("channel_open_session failed: {e}"))
    }

    /// Spawns the single owning task for a freshly connected `Handle`, inserts its
    /// request sender into the pool, and returns a clone of that sender.
    fn spawn_owner(
        &self,
        key: ConnectionKey,
        handle: Handle<ClientHandler>,
    ) -> mpsc::Sender<ConnReq> {
        let (tx, rx) = mpsc::channel::<ConnReq>(32);
        let pool = self.inner.clone();
        let evict_key = key.clone();
        tokio::spawn(async move {
            owner_loop(handle, rx).await;
            // Self-eviction on exit: the connection is dead (transport dropped or
            // all requesters gone), so the next open_pane reconnects fresh.
            pool.lock().unwrap().remove(&evict_key);
        });
        self.inner
            .lock()
            .unwrap()
            .insert(key, PooledConnection { tx: tx.clone() });
        tx
    }
}

impl Default for ConnectionPool {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
impl ConnectionPool {
    /// Number of pooled connection entries (test-only liveness probe for the
    /// dead-connection-eviction assertion, plan W3 AC4).
    pub(crate) fn entry_count(&self) -> usize {
        self.inner.lock().unwrap().len()
    }

    /// Whether a key currently has a LIVE (non-closed) owning task.
    pub(crate) fn has_live(&self, host: &str, port: u16, username: &str) -> bool {
        let key = ConnectionKey {
            host: host.to_string(),
            port,
            username: username.to_string(),
        };
        self.live_sender(&key).is_some()
    }
}

/// How often the idle owning task polls the transport for liveness, so a
/// silently-dropped connection is evicted within a bounded window even when no
/// `OpenSession` request is in flight (plan W3 AC4 / W4: a dropped link surfaces
/// promptly). Tied loosely to the keepalive cadence.
const LIVENESS_POLL: std::time::Duration = std::time::Duration::from_secs(2);

/// The owning task's loop: the ONLY place the russh `Handle` is touched. Serves
/// `OpenSession` requests, and while idle polls the transport so a dropped
/// connection is detected promptly. Exits when every requester drops (all `tx`
/// gone), or the transport dies (`is_closed()` / a `channel_open_session` error on
/// a closed handle). On exit the `Handle` is dropped (disconnecting the transport)
/// and the spawner evicts the pool entry, so the next `open_pane` reconnects fresh.
async fn owner_loop(handle: Handle<ClientHandler>, mut rx: mpsc::Receiver<ConnReq>) {
    loop {
        tokio::select! {
            maybe_req = rx.recv() => {
                let Some(ConnReq::OpenSession { reply }) = maybe_req else {
                    // All requesters dropped: nothing more to own.
                    break;
                };
                // If the transport has already dropped, surface that and stop
                // owning a dead connection.
                if handle.is_closed() {
                    let _ = reply.send(Err(russh::Error::Disconnect));
                    break;
                }
                let result = handle.channel_open_session().await;
                let failed = result.is_err();
                let _ = reply.send(result);
                // A failed open on a connection that just closed means the
                // transport is dead — exit so the pool evicts and reconnects.
                if failed && handle.is_closed() {
                    break;
                }
            }
            _ = tokio::time::sleep(LIVENESS_POLL) => {
                // Idle liveness check: a silently-dropped link (server gone,
                // keepalive timeout) closes the handle's sender — evict promptly.
                if handle.is_closed() {
                    break;
                }
            }
        }
    }
    // Best-effort clean disconnect; ignore errors (the link may already be down).
    let _ = handle
        .disconnect(russh::Disconnect::ByApplication, "", "")
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connection_key_equality_is_host_port_user() {
        let a = ConnectionKey {
            host: "h".into(),
            port: 22,
            username: "u".into(),
        };
        let b = a.clone();
        assert_eq!(a, b);
        let c = ConnectionKey {
            host: "h".into(),
            port: 2222,
            username: "u".into(),
        };
        assert_ne!(a, c);
    }
}
