use std::future::{poll_fn, Future};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::task::Poll;
use std::time::Duration;

use tokio::sync::Semaphore;

use super::*;

fn isolated_state() -> AppState {
    AppState::with_known_hosts_path(
        std::env::temp_dir().join(format!("backend-close-{}.json", uuid::Uuid::new_v4())),
    )
}

async fn bounded<F: Future>(future: F) -> F::Output {
    tokio::time::timeout(Duration::from_secs(3), future)
        .await
        .expect("close scenario completes within its bound")
}

async fn assert_pending<F: Future>(mut future: Pin<&mut F>) {
    assert!(poll_fn(|cx| Poll::Ready(future.as_mut().poll(cx)))
        .await
        .is_pending());
}

struct GatedRetrySession {
    calls: AtomicUsize,
    entered: Semaphore,
    release: Semaphore,
    panic_first: bool,
}

impl GatedRetrySession {
    fn new(panic_first: bool) -> Arc<Self> {
        Arc::new(Self {
            calls: AtomicUsize::new(0),
            entered: Semaphore::new(0),
            release: Semaphore::new(0),
            panic_first,
        })
    }
}

#[async_trait::async_trait]
impl Session for GatedRetrySession {
    async fn write(&self, _data: &[u8]) -> anyhow::Result<()> {
        Ok(())
    }

    async fn resize(&self, _cols: u16, _rows: u16) -> anyhow::Result<()> {
        Ok(())
    }

    async fn close(&self) -> anyhow::Result<()> {
        if self.calls.fetch_add(1, Ordering::SeqCst) == 0 {
            assert!(!self.panic_first, "injected adapter panic");
            self.entered.add_permits(1);
            bounded(self.release.acquire()).await?.forget();
            return Err(anyhow::anyhow!("injected close failure"));
        }
        Ok(())
    }
}

#[tokio::test]
async fn close_shares_failure_then_retains_session_for_retry() {
    let state = isolated_state();
    let session = GatedRetrySession::new(false);
    let id = state.register(session.clone());
    let mut first = Box::pin(state.close(id));
    assert_pending(first.as_mut()).await;
    bounded(session.entered.acquire()).await.unwrap().forget();
    let mut second = Box::pin(state.close(id));
    assert_pending(second.as_mut()).await;
    session.release.add_permits(1);

    assert_eq!(bounded(first).await.unwrap_err().to_string(), "injected close failure");
    assert_eq!(bounded(second).await.unwrap_err().to_string(), "injected close failure");
    assert_eq!(session.calls.load(Ordering::SeqCst), 1);
    assert!(state.get(id).is_some());
    bounded(state.close(id)).await.expect("retry succeeds");
    assert_eq!(session.calls.load(Ordering::SeqCst), 2);
    assert!(state.get(id).is_none());
    bounded(state.close(id)).await.expect("successful close is idempotent");
    assert_eq!(session.calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn close_is_idempotent_after_success() {
    bounded(isolated_state().close(404)).await.expect("absent id is already closed");
}

#[tokio::test]
async fn close_resumes_in_progress_attempt_after_caller_is_cancelled() {
    let state = isolated_state();
    let session = GatedRetrySession::new(false);
    let id = state.register(session.clone());
    let mut original = Box::pin(state.close(id));
    assert_pending(original.as_mut()).await;
    bounded(session.entered.acquire()).await.unwrap().forget();
    drop(original);

    for _ in 0..3 {
        let mut interrupted = Box::pin(state.close(id));
        assert_pending(interrupted.as_mut()).await;
        drop(interrupted);
    }
    let mut resumed = Box::pin(state.close(id));
    assert_pending(resumed.as_mut()).await;
    session.release.add_permits(1);
    assert_eq!(bounded(resumed).await.unwrap_err().to_string(), "injected close failure");
    assert_eq!(session.calls.load(Ordering::SeqCst), 1);
    assert!(state.get(id).is_some());
    bounded(state.close(id)).await.expect("retry succeeds after interruptions");
}

#[tokio::test]
async fn close_panic_returns_error_and_retains_entry_for_retry() {
    let state = isolated_state();
    let session = GatedRetrySession::new(true);
    let id = state.register(session.clone());
    bounded(state.close(id)).await.expect_err("panic is observable");
    assert!(state.get(id).is_some(), "panic must retain the adapter");
    bounded(state.close(id)).await.expect("panic resets the attempt for retry");
    assert_eq!(session.calls.load(Ordering::SeqCst), 2);
    assert!(state.get(id).is_none());
}

#[test]
fn known_hosts_override_path_is_used_without_loading_the_default_profile() {
    let path = std::env::temp_dir().join(format!(
        "known-hosts-isolation-{}.json",
        uuid::Uuid::new_v4()
    ));
    std::fs::write(
        &path,
        r#"{"isolated.example:22":{"key_type":"ssh-ed25519","sha256_fingerprint_base64":"FIXTURE"}}"#,
    )
    .expect("write isolated known-host fixture");

    let state = AppState::with_known_hosts_path(path.clone());
    let known_hosts = state.known_hosts();
    let mut store = lock_recover(&known_hosts);
    assert!(store.lookup("isolated.example", 22).is_some());
    store.record("written.example", 2222, "ssh-ed25519", "TEST_ONLY");
    drop(store);

    let persisted = std::fs::read_to_string(&path).expect("read isolated known-host fixture");
    assert!(persisted.contains("written.example:2222"));
    std::fs::remove_file(&path).expect("remove isolated known-host fixture");
}

#[test]
fn known_hosts_environment_override_is_cross_platform_and_exact() {
    let path = std::env::temp_dir()
        .join("profile with spaces")
        .join("known_hosts.json");
    assert_eq!(
        AppState::known_hosts_path_from_override(Some(path.clone().into_os_string())),
        path
    );
}

#[test]
fn known_hosts_default_path_is_preserved_when_override_is_absent() {
    let base = dirs::config_dir().unwrap_or_else(|| std::path::PathBuf::from("."));
    assert_eq!(
        AppState::known_hosts_path_from_override(None),
        base.join("TerminalApp").join("known_hosts.json")
    );
}
