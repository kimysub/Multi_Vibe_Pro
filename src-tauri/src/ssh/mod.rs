//! SSH engine (plan W1/W3). Will hold: `connection` (one russh `client::Handle`
//! per host on its own task), `pool` (one connection per host:port:user, N
//! channels — ≙ Swift `ConnectionPool`), `handler` (russh
//! `client::Handler::check_server_key` → the ported `hostkey` TOFU gate), `auth`
//! (publickey / password / keyboard-interactive ladder), and `signer` (russh
//! `auth::Signer` — software keys in v1, TPM/NCryptSignHash post-v1).
//!
//! The dependency set (`russh` with the `ring` backend, plus `russh-sftp`) is
//! already wired in `Cargo.toml` and compiled by the build, validating the
//! plan's central claim: pure-Rust, no OpenSSL/libssh2/NASM on Windows MSVC.
//! Implementation lands in W1.
