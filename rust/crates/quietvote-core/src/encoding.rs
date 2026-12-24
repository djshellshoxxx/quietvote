//! Strict hex and fixed-width big-endian framing (QV-16 s5.1).

use crate::CoreError;

/// Lower-case hex only. Upper case and odd lengths are refused, never normalised.
pub fn hex_decode(text: &str) -> Result<Vec<u8>, CoreError> {
    if !text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(CoreError::Parse("not lower-case hex"));
    }
    hex::decode(text).map_err(|_| CoreError::Parse("odd-length hex"))
}

pub fn hex_encode(bytes: &[u8]) -> String {
    hex::encode(bytes)
}

pub fn u32_be(n: u32) -> [u8; 4] {
    n.to_be_bytes()
}

pub fn u64_be(n: u64) -> [u8; 8] {
    n.to_be_bytes()
}

/// Append `u32(len(x)) || x`. Refuses a length that does not fit in `u32`.
pub fn push_lp(out: &mut Vec<u8>, x: &[u8]) -> Result<(), CoreError> {
    let len = u32::try_from(x.len()).map_err(|_| CoreError::Schema("field too long"))?;
    out.extend_from_slice(&u32_be(len));
    out.extend_from_slice(x);
    Ok(())
}
