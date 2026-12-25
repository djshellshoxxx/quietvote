//! Hash-only portable protocol primitives: QV-JSON, framed hashes, RFC 9162 Merkle.
//!
//! Experimental and unaudited. Not for real or binding elections.
//!
//! This crate does **no** group or scalar arithmetic, signature verification,
//! encryption or proof verification, and produces no election verdict.

#![forbid(unsafe_code)]

pub mod adapter;
pub mod board;
pub mod encoding;
mod error;
pub mod framed;
pub mod merkle;
mod nfc;
pub mod qvjson;

pub use error::{CoreError, Unsupported};
