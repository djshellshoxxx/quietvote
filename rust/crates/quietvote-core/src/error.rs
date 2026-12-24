use std::fmt;

/// Something this crate deliberately does not do. Never a verdict on the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unsupported {
    /// Text outside the conservative range that is provably NFC without Unicode tables.
    UnprovenNfc,
    /// `hs` / `hs_nz` labels need reduction modulo the group order.
    HashToScalar,
    /// Adapter operation that is not implemented.
    Operation,
}

/// Rust-local error type. It is not the QV-34 s9.2 registry (`ERR_*`) and defines
/// no mapping to it (OD-03 / D-09 are open).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoreError {
    /// Input is not valid QV-JSON or not strict lower-case hex.
    Parse(&'static str),
    /// Input has the wrong shape, type or range.
    Schema(&'static str),
    /// Label is not registered, or is used with the wrong output kind.
    Domain(&'static str),
    /// Voter roll has a wrong key length, a duplicate or is unsorted.
    Roll(&'static str),
    /// Outcome evaluation rule or domain invariant violated.
    Rules(&'static str),
    Unsupported(Unsupported),
}

impl CoreError {
    /// The error string that the candidate vectors and the Python adapter use
    /// for the same condition. Transport detail only.
    pub fn wire_code(&self) -> &'static str {
        match self {
            Self::Parse(_) => "E_PARSE",
            Self::Schema(_) => "E_SCHEMA",
            Self::Domain(_) => "E_DOMAIN_UNKNOWN",
            Self::Roll(_) => "E_ROLL",
            Self::Rules(_) => "E_RULES",
            Self::Unsupported(_) => "ERR_UNSUPPORTED_OP",
        }
    }
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Parse(m) => write!(f, "parse error: {m}"),
            Self::Schema(m) => write!(f, "schema error: {m}"),
            Self::Domain(m) => write!(f, "domain label error: {m}"),
            Self::Roll(m) => write!(f, "voter roll error: {m}"),
            Self::Rules(m) => write!(f, "rules error: {m}"),
            Self::Unsupported(u) => write!(f, "unsupported: {u:?}"),
        }
    }
}

impl std::error::Error for CoreError {}
