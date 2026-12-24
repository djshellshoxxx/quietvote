//! Typed protocol identifiers for the QuietVote experimental Rust reference core.
//!
//! Not a cryptographic implementation. Not for real or binding elections.
//!
//! ErrorCode = QV-34 s9.2 registry (ERR_*, 24 documented codes; the doc calls the list an
//! "excerpt"). The verifier's E_* codes (packages/protocol/src/types.ts, 50 members) are a
//! different family with zero shared names. Mapping between them is an OPEN owner/spec question
//! (qv/b8-sdk-contracts docs/sdk/SDK-ERROR-MODEL.md, OD-03). No bridge is implemented here.
//! The variant tables mirror the copied fixtures; drift is caught by the
//! `quietvote-conformance` drift-guard tests, not by this crate.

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

use std::fmt;
use std::str::FromStr;

/// Error returned when a wire string does not name a known variant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseEnumError {
    kind: &'static str,
    input: String,
}

impl ParseEnumError {
    /// Name of the enum that was being parsed, for example `"ErrorCode"`.
    pub fn kind(&self) -> &'static str {
        self.kind
    }

    /// The rejected input, verbatim.
    pub fn input(&self) -> &str {
        &self.input
    }
}

impl fmt::Display for ParseEnumError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Debug-format the input so control characters cannot inject output.
        write!(f, "unknown {} {:?}", self.kind, self.input)
    }
}

impl std::error::Error for ParseEnumError {}

macro_rules! wire_enum {
    (
        $(#[$meta:meta])*
        $name:ident, $kind:literal, {
            $( $variant:ident => $text:literal ),+ $(,)?
        }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub enum $name {
            $( #[doc = $text] $variant ),+
        }

        impl $name {
            /// Every variant, in declaration order.
            pub const ALL: &'static [Self] = &[ $( Self::$variant ),+ ];

            /// The wire string for this variant.
            pub fn as_str(&self) -> &'static str {
                match self {
                    $( Self::$variant => $text ),+
                }
            }
        }

        impl FromStr for $name {
            type Err = ParseEnumError;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                match s {
                    $( $text => Ok(Self::$variant), )+
                    _ => Err(ParseEnumError { kind: $kind, input: s.to_owned() }),
                }
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

wire_enum! {
    /// Error codes from the QV-34 section 9.2 registry (24 documented codes).
    ErrorCode, "ErrorCode", {
        PointEncoding => "ERR_POINT_ENCODING",
        ScalarRange => "ERR_SCALAR_RANGE",
        Length => "ERR_LENGTH",
        DomainUnknown => "ERR_DOMAIN_UNKNOWN",
        SigInvalid => "ERR_SIG_INVALID",
        ProofInvalid => "ERR_PROOF_INVALID",
        ProofStatement => "ERR_PROOF_STATEMENT",
        NotInRoll => "ERR_NOT_IN_ROLL",
        MerkleProof => "ERR_MERKLE_PROOF",
        Equivocation => "ERR_EQUIVOCATION",
        TreeRegress => "ERR_TREE_REGRESS",
        ShareInvalid => "ERR_SHARE_INVALID",
        Threshold => "ERR_THRESHOLD",
        DupIndex => "ERR_DUP_INDEX",
        TallyOverflow => "ERR_TALLY_OVERFLOW",
        TallyNoninteger => "ERR_TALLY_NONINTEGER",
        Rules => "ERR_RULES",
        ManifestField => "ERR_MANIFEST_FIELD",
        BidiControl => "ERR_BIDI_CONTROL",
        LangTag => "ERR_LANG_TAG",
        Canon => "ERR_CANON",
        ElectionBinding => "ERR_ELECTION_BINDING",
        SpoiledAndCast => "ERR_SPOILED_AND_CAST",
        UnsupportedVersion => "ERR_UNSUPPORTED_VERSION",
    }
}

wire_enum! {
    /// Named verifier checks from QV-34 section 9.1 (`schema/check-ids.json`).
    CheckId, "CheckId", {
        ManifestHash => "chk.manifest.hash",
        ManifestSig => "chk.manifest.sig",
        KeysTrustees => "chk.keys.trustees",
        BoardAppendOnly => "chk.board.append_only",
        BoardWitness => "chk.board.witness",
        BallotsValid => "chk.ballots.valid",
        BallotsLatest => "chk.ballots.latest",
        TallyAggregate => "chk.tally.aggregate",
        TallyDecrypt => "chk.tally.decrypt",
        ResultRules => "chk.result.rules",
        BenalohSpoiled => "chk.benaloh.spoiled",
        ReceiptsSample => "chk.receipts.sample",
        EncodingCanonical => "chk.encoding.canonical",
        TimeWindow => "chk.time.window",
    }
}
