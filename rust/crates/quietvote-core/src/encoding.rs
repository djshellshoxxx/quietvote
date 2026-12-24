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

/// Canonical base64: standard alphabet with padding (`url = false`), or the URL
/// alphabet without padding. Non-zero unused bits are refused.
pub fn base64_decode(text: &str, url: bool) -> Result<Vec<u8>, CoreError> {
    let bad = CoreError::Parse("not canonical base64");
    let mut body = text.as_bytes();
    if !url {
        if !body.len().is_multiple_of(4) {
            return Err(bad);
        }
        let padding = body
            .iter()
            .rev()
            .take(2)
            .take_while(|&&b| b == b'=')
            .count();
        let trimmed_len = body.len().checked_sub(padding).ok_or(bad)?;
        body = body.get(..trimmed_len).ok_or(bad)?;
    }
    if body.len() % 4 == 1 {
        return Err(bad);
    }
    let (c62, c63) = if url { (b'-', b'_') } else { (b'+', b'/') };
    let mut out = Vec::with_capacity(body.len() / 4 * 3 + 2);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &c in body {
        let value = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            c if c == c62 => 62,
            c if c == c63 => 63,
            _ => return Err(bad),
        };
        acc = (acc << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    if acc != 0 {
        return Err(bad);
    }
    Ok(out)
}
