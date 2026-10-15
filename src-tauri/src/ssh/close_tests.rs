use super::*;
use crate::remote::command_runner::RemoteCommandRunner;

async fn runner_fixture(status: Option<u32>) -> (RunningFixture, TempStore, RemoteCommandRunner) {
    let (key, _) = client_key_and_pem();
    let mut authorized = authorized_for(&key);
    authorized.exec_status = status;
    let fixture = test_fixture::start(authorized).await;
    let store = TempStore::new();
    let runner = RemoteCommandRunner::new(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(key)),
        ConnectionPool::new(),
        store.shared(),
    )
    .with_timeout(Duration::from_secs(5));
    (fixture, store, runner)
}

#[tokio::test]
async fn runner_preserves_output_when_status_zero_arrives_after_eof() {
    let (fixture, _store, runner) = runner_fixture(Some(0)).await;
    let result = runner.run("PIN_OUTPUT\r\n").await;
    fixture.shutdown().await;
    assert_eq!(result.expect("observed zero exit"), "PIN_OUTPUT\n\n");
}

#[tokio::test]
async fn legacy_run_preserves_output_from_nonzero_exit() {
    let (fixture, _store, runner) = runner_fixture(Some(7)).await;
    let result = runner.run("LEGACY_FAILURE_OUTPUT").await;
    fixture.shutdown().await;
    assert_eq!(result.expect("caller interprets failure output"), "LEGACY_FAILURE_OUTPUT\n");
}

#[tokio::test]
async fn legacy_run_preserves_output_without_exit_status() {
    let (fixture, _store, runner) = runner_fixture(None).await;
    let result = runner.run("LEGACY_MISSING_STATUS").await;
    fixture.shutdown().await;
    assert_eq!(result.expect("legacy output contract"), "LEGACY_MISSING_STATUS\n");
}

#[tokio::test]
async fn checked_runner_accepts_status_zero_after_eof() {
    let (fixture, _store, runner) = runner_fixture(Some(0)).await;
    let result = runner.run_checked("CHECKED_OUTPUT").await;
    fixture.shutdown().await;
    assert_eq!(result.expect("observed zero exit"), "CHECKED_OUTPUT\n");
}

#[tokio::test]
async fn runner_reports_nonzero_exit_after_collecting_trailing_output() {
    let (fixture, _store, runner) = runner_fixture(Some(7)).await;
    let result = runner.run_checked("TAIL_AFTER_STATUS").await;
    fixture.shutdown().await;
    let error = result.expect_err("status 7 must not become success").to_string();
    assert!(error.contains("status 7"), "{error}");
    assert!(error.contains("TAIL_AFTER_STATUS"), "{error}");
}

#[tokio::test]
async fn runner_rejects_channel_close_without_exit_status() {
    let (fixture, _store, runner) = runner_fixture(None).await;
    let result = runner.run_checked("MISSING_STATUS").await;
    fixture.shutdown().await;
    assert!(result.is_err(), "EOF/close alone cannot prove command success");
}

#[tokio::test]
async fn reap_propagates_remote_command_failure() {
    let (fixture, _store, runner) = runner_fixture(Some(7)).await;
    let result = crate::remote::reaper::reap(runner, "qa-close-fixture".into()).await;
    fixture.shutdown().await;
    assert!(result.is_err(), "remote reap must expose status 7");
}

#[tokio::test]
async fn runner_rejects_invalid_credentials() {
    let (fixture, _store, mut runner) = runner_fixture(Some(0)).await;
    runner.auth = AuthParams::Password("not-the-fixture-password".into());
    let result = runner.run("UNAUTHORIZED").await;
    fixture.shutdown().await;
    assert!(result.is_err(), "failed authentication must not execute a command");
}
