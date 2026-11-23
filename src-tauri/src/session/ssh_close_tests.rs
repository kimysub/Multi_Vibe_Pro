use std::future::{poll_fn, Future};
use std::pin::Pin;
use std::task::Poll;

use tokio::sync::oneshot;

use super::*;

async fn bounded<F: Future>(future: F) -> F::Output {
    tokio::time::timeout(Duration::from_secs(3), future)
        .await
        .expect("SSH close scenario completes within its bound")
}

async fn assert_pending<F: Future>(mut future: Pin<&mut F>) {
    assert!(poll_fn(|cx| Poll::Ready(future.as_mut().poll(cx)))
        .await
        .is_pending());
}

fn fixture() -> (SshSession, mpsc::Receiver<Cmd>, watch::Sender<Option<Result<(), String>>>) {
    let (tx, rx) = mpsc::channel(1);
    let (owner, completion) = watch::channel(None);
    (SshSession::from_owner_channels(tx, completion), rx, owner)
}

async fn receive_close(commands: &mut mpsc::Receiver<Cmd>) -> oneshot::Sender<CloseResult> {
    match bounded(commands.recv()).await {
        Some(Cmd::Close(reply)) => reply,
        Some(_) => panic!("expected close command"),
        None => panic!("SSH owner command queue closed"),
    }
}

#[tokio::test]
async fn close_failure_is_shared_then_retry_starts_a_new_owner_operation() {
    let (session, mut commands, owner) = fixture();
    let mut first = Box::pin(session.close());
    assert_pending(first.as_mut()).await;
    let first_reply = receive_close(&mut commands).await;
    let mut concurrent = Box::pin(session.close());
    assert_pending(concurrent.as_mut()).await;
    first_reply
        .send(Err("injected channel failure".into()))
        .expect("first close attempt is observed");
    assert_eq!(bounded(first).await.unwrap_err().to_string(), "injected channel failure");
    assert_eq!(bounded(concurrent).await.unwrap_err().to_string(), "injected channel failure");

    let mut retry = Box::pin(session.close());
    assert_pending(retry.as_mut()).await;
    receive_close(&mut commands)
        .await
        .send(Ok(()))
        .expect("retry result is observed");
    bounded(retry).await.expect("new close attempt can recover");

    drop(owner.send_replace(Some(Ok(()))));
    drop(commands);
    drop(owner);
    bounded(session.close()).await.expect("confirmed close is idempotent");
}

#[tokio::test]
async fn close_observes_natural_completion_with_close_still_queued() {
    let (session, mut commands, owner) = fixture();
    let mut close = Box::pin(session.close());
    assert_pending(close.as_mut()).await;
    let _queued = receive_close(&mut commands).await;
    drop(owner.send_replace(Some(Ok(()))));
    drop(commands);
    drop(owner);
    bounded(close).await.expect("peer close wins over queued command");
    bounded(session.close()).await.expect("observed success is idempotent");
}

#[tokio::test]
async fn close_rejects_owner_loss_without_a_terminal_result() {
    let (session, commands, owner) = fixture();
    drop(commands);
    drop(owner);
    for _ in 0..3 {
        let error = bounded(session.close())
            .await
            .expect_err("closed queue is not a success receipt")
            .to_string();
        assert!(error.contains("owner"), "permanent owner loss must remain explicit: {error}");
    }
}

#[tokio::test]
async fn close_completion_survives_cancelled_waiter_and_full_queue() {
    let (session, mut commands, owner) = fixture();
    let mut original = Box::pin(session.close());
    assert_pending(original.as_mut()).await;
    let reply = receive_close(&mut commands).await;
    drop(original);
    let mut resumed = Box::pin(session.close());
    assert_pending(resumed.as_mut()).await;
    reply.send(Ok(())).expect("owner observes the in-progress close");
    drop(owner.send_replace(Some(Ok(()))));
    bounded(resumed).await.expect("completion wins even with a full command queue");
    drop(commands);
}

#[tokio::test]
async fn app_state_retry_reaches_a_new_ssh_close_before_persistent_cleanup() {
    let state = crate::state::AppState::with_known_hosts_path(
        std::env::temp_dir().join(format!("ssh-retry-{}.json", uuid::Uuid::new_v4())),
    );
    let (session, mut commands, owner) = fixture();
    let id = state.register(Arc::new(session));

    let mut first = Box::pin(state.close(id));
    assert_pending(first.as_mut()).await;
    receive_close(&mut commands)
        .await
        .send(Err("injected acknowledgement failure".into()))
        .expect("first close result is observed");
    assert_eq!(
        bounded(first).await.unwrap_err().to_string(),
        "injected acknowledgement failure"
    );
    assert!(state.get(id).is_some(), "failed detach remains retryable");

    let mut retry = Box::pin(state.close(id));
    assert_pending(retry.as_mut()).await;
    receive_close(&mut commands)
        .await
        .send(Ok(()))
        .expect("retry result is observed");
    drop(owner.send_replace(Some(Ok(()))));
    bounded(retry).await.expect("retry confirms detach");
    assert!(
        state.get(id).is_none(),
        "confirmed detach lets the caller continue to explicit persistent cleanup"
    );

    drop(commands);
    drop(owner);
}

#[tokio::test]
async fn close_succeeds_once_the_owner_ended_with_a_transport_error() {
    // A dropped transport ends the owner with an error; the channel is gone, so
    // close (and every retry) must succeed instead of replaying that error.
    let (session, commands, owner) = fixture();
    drop(owner.send_replace(Some(Err("ssh transport ended before channel close".into()))));
    drop(commands);
    for _ in 0..3 {
        bounded(session.close()).await.expect("an ended channel is already closed");
    }
    drop(owner);
}

#[tokio::test]
async fn close_succeeds_when_the_transport_drops_mid_close() {
    let (session, mut commands, owner) = fixture();
    let mut close = Box::pin(session.close());
    assert_pending(close.as_mut()).await;
    let reply = receive_close(&mut commands).await;
    // The owner ends without answering this attempt (transport died).
    drop(reply);
    drop(owner.send_replace(Some(Err("ssh transport ended before channel close".into()))));
    bounded(close).await.expect("owner ending settles the close");
    drop(commands);
    drop(owner);
}

#[tokio::test]
async fn app_state_drops_a_session_whose_owner_already_ended() {
    let state = crate::state::AppState::with_known_hosts_path(
        std::env::temp_dir().join(format!("ssh-ended-{}.json", uuid::Uuid::new_v4())),
    );
    let (session, commands, owner) = fixture();
    let id = state.register(Arc::new(session));
    drop(owner.send_replace(Some(Err("ssh transport ended before channel close".into()))));
    drop(commands);
    bounded(state.close(id)).await.expect("close of an ended session succeeds");
    assert!(state.get(id).is_none(), "an ended session leaves the registry");
    drop(owner);
}
