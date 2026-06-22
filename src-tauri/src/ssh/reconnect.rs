//! Reconnect classifier (plan W4, ≙ the Architecture §4.5 reconnect decision
//! table).
//!
//! The actual reconnect is driven by the FRONTEND re-calling `spawn` with the
//! same SSH params + `tmux_id` (so `tmux new-session -A -s <id>` re-attaches the
//! live remote session). This module owns only the *policy*: given a disconnect
//! cause, decide whether a reconnect should even be offered.
//!
//! [`classify_disconnect`] is PURE and unit-tested:
//!   * auth rejected / host-key mismatch  ⇒ [`Retryable::Permanent`]  (re-trying
//!     blindly cannot succeed and a host-key mismatch is a potential MITM — never
//!     auto-retry, plan W4 AC4);
//!   * clean close / transport drop / keepalive timeout ⇒ [`Retryable::Retryable`]
//!     (a laptop sleep / WiFi handoff / NAT idle-timeout — re-attach is the payoff).
//!
//! The classifier reads a structured [`DisconnectCause`] rather than parsing error
//! strings, so the connect path tags the cause once at the point it is known.

/// Whether a disconnect should offer a reconnect affordance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Retryable {
    /// Transient/clean: a reconnect (tmux re-attach) is worth offering.
    Retryable,
    /// Terminal: re-trying cannot help (or is unsafe). No auto-retry.
    Permanent,
}

/// The structured reason a session ended, tagged at the point it is known so the
/// classifier never has to parse a human error string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisconnectCause {
    /// The server rejected every offered authentication method. Permanent: the
    /// same credentials will be rejected again.
    AuthRejected,
    /// The presented host key did not match the recorded TOFU fingerprint — a
    /// potential MITM. Permanent and must NEVER auto-retry (plan W4 AC4).
    HostKeyMismatch,
    /// The peer closed the channel/connection cleanly (EOF / Close / explicit
    /// disconnect). Retryable: re-attach the still-live tmux session.
    CleanClose,
    /// The transport dropped unexpectedly — TCP reset, keepalive timeout, I/O
    /// error (laptop sleep / WiFi handoff / NAT idle-timeout). Retryable.
    TransportDrop,
}

/// PURE classifier (plan W4): maps a disconnect cause to a reconnect policy.
pub fn classify_disconnect(cause: DisconnectCause) -> Retryable {
    match cause {
        DisconnectCause::AuthRejected | DisconnectCause::HostKeyMismatch => Retryable::Permanent,
        DisconnectCause::CleanClose | DisconnectCause::TransportDrop => Retryable::Retryable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_rejected_is_permanent() {
        assert_eq!(
            classify_disconnect(DisconnectCause::AuthRejected),
            Retryable::Permanent
        );
    }

    #[test]
    fn host_key_mismatch_is_permanent() {
        assert_eq!(
            classify_disconnect(DisconnectCause::HostKeyMismatch),
            Retryable::Permanent
        );
    }

    #[test]
    fn clean_close_is_retryable() {
        assert_eq!(
            classify_disconnect(DisconnectCause::CleanClose),
            Retryable::Retryable
        );
    }

    #[test]
    fn transport_drop_is_retryable() {
        assert_eq!(
            classify_disconnect(DisconnectCause::TransportDrop),
            Retryable::Retryable
        );
    }
}
