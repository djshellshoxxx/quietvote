//! QV-16 s5.3 framed hash and s5.4 label registry.
//!
//! `hs` / `hs_nz` labels are listed, and their preimage can be built, but their
//! scalar output is unsupported: it needs reduction modulo the group order.

use sha2::{Digest, Sha256, Sha512};

use crate::encoding::{push_lp, u32_be};
use crate::{CoreError, Unsupported};

const FRAME_TAG: &[u8] = b"QV1-HASH";
const SUITE: &[u8] = b"qv1-r255-sha2";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    H256,
    H512,
    Hs,
    HsNz,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::H256 => "H256",
            Self::H512 => "H512",
            Self::Hs => "hs",
            Self::HsNz => "hs_nz",
        }
    }
}

/// Closed label registry. Adding a label needs a specification revision.
pub const LABELS: &[(&str, Kind)] = &[
    ("manifest", Kind::H256),
    ("dkg-commit", Kind::H256),
    ("dkg-transcript", Kind::H256),
    ("dkg-dealing", Kind::H256),
    ("election-ctx", Kind::H256),
    ("pok", Kind::Hs),
    ("pok-share", Kind::Hs),
    ("cp-dh", Kind::Hs),
    ("cds01", Kind::Hs),
    ("cp-limit", Kind::Hs),
    ("cp-dec", Kind::Hs),
    ("cp-dec-spoil", Kind::Hs),
    ("ballot-code", Kind::H256),
    ("binder-roll", Kind::H256),
    ("sig-cast", Kind::H256),
    ("sig-spoil", Kind::H256),
    ("sig-record", Kind::H256),
    ("voter-nonce-key", Kind::H256),
    ("ballot-seed", Kind::H512),
    ("selvec", Kind::H256),
    ("enc-nonce", Kind::HsNz),
    ("proof-w", Kind::HsNz),
    ("proof-csim", Kind::Hs),
    ("proof-ssim", Kind::Hs),
    ("limit-w", Kind::HsNz),
    ("cp-dec-nonce", Kind::HsNz),
    ("pok-nonce", Kind::HsNz),
    ("pok-share-nonce", Kind::HsNz),
    ("cp-dh-nonce", Kind::HsNz),
    ("reveal", Kind::H256),
];

pub fn label_kind(label: &str) -> Result<Kind, CoreError> {
    LABELS
        .iter()
        .find(|(name, _)| *name == label)
        .map(|&(_, kind)| kind)
        .ok_or(CoreError::Domain("label is not registered"))
}

/// `FRAME(label; fields)` for any registered label.
pub fn frame(label: &str, fields: &[&[u8]]) -> Result<Vec<u8>, CoreError> {
    label_kind(label)?;
    let count = u32::try_from(fields.len()).map_err(|_| CoreError::Schema("too many fields"))?;
    let mut out = Vec::new();
    push_lp(&mut out, FRAME_TAG)?;
    push_lp(&mut out, SUITE)?;
    push_lp(&mut out, label.as_bytes())?;
    out.extend_from_slice(&u32_be(count));
    for field in fields {
        push_lp(&mut out, field)?;
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tagged {
    pub preimage: Vec<u8>,
    pub digest: Vec<u8>,
}

/// Framed `H256` or `H512`. `kind` must match the label's registered kind.
pub fn tagged_hash(label: &str, kind: Kind, fields: &[&[u8]]) -> Result<Tagged, CoreError> {
    if label_kind(label)? != kind {
        return Err(CoreError::Domain("label has another output kind"));
    }
    let preimage = frame(label, fields)?;
    let digest = match kind {
        Kind::H256 => sha256(&preimage).to_vec(),
        Kind::H512 => sha512(&preimage).to_vec(),
        Kind::Hs | Kind::HsNz => return Err(CoreError::Unsupported(Unsupported::HashToScalar)),
    };
    Ok(Tagged { preimage, digest })
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

pub fn sha512(data: &[u8]) -> [u8; 64] {
    Sha512::digest(data).into()
}
