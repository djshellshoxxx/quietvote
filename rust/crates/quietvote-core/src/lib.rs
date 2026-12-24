//! Hash-only portable protocol primitives: QV-JSON, framed hashes, RFC 9162 Merkle.
//!
//! Experimental and unaudited. Not for real or binding elections.
//!
//! This crate does **no** group or scalar arithmetic, signature verification,
//! encryption or proof verification, and produces no election verdict.

#![forbid(unsafe_code)]
#![deny(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]
#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )
)]

pub mod adapter;
pub mod ballot;
pub mod board;
pub mod encoding;
mod error;
pub mod framed;
pub mod governance;
pub mod merkle;
mod nfc;
pub mod qvjson;
pub mod rules;

pub use error::{CoreError, Unsupported};
