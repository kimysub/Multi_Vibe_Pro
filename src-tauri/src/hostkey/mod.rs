//! Host-key Trust-On-First-Use (≙ Swift `KnownHostsStore` + `HostKeyVerifier`,
//! Architecture §4.3). Ported pure logic + tests. In W1 the verifier is invoked
//! from russh's `client::Handler::check_server_key`.

pub mod known_hosts;
pub mod verifier;
