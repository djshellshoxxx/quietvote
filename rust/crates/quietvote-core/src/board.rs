//! Hash-only structure check of a QV-18 board export.
//!
//! **Signatures are NOT checked**: not the checkpoint (log) signature, not
//! witness cosignatures, not entry author signatures. Anyone can build an export
//! that passes. A pass means only that the export agrees with itself and with
//! the origin the caller expects. It is not log verification and gives no
//! verdict on an election.
//!
//! Also not checked: author authorization, entry types, references, grammar,
//! per-type body limits, receipts, policy, witness quorum.
//!
//! Behaviour follows `packages/board/src/checkpoint.ts` and
//! `verifier-py/qv_verifier/logwire.py`. Where the two differ on a note, the
//! result is [`BoardError::ReferencesDisagree`]: neither side is chosen.
//! Python also rejects header contents this check skips (see the list above).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use crate::encoding::base64_decode;
use crate::framed::sha256;
use crate::merkle::{leaf_hash, tree_hash, Hash};
use crate::qvjson::{self, Value, MAX_SAFE_INTEGER};

const MAX_HEADER_BYTES: usize = 2048;

/// Top-level export fields. Both references require all of them.
const EXPORT_FIELDS: [&str; 12] = [
    "format",
    "origin",
    "created_at",
    "tree_size",
    "root_b64",
    "entries",
    "checkpoints",
    "policy",
    "redactions",
    "generator",
    "spec",
    "receipts",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BoardError {
    /// The export, an entry header or a note is malformed.
    Format(&'static str),
    /// An origin differs from the expected one.
    Origin,
    /// Entry sequence numbers are not `0, 1, 2, ...`.
    Sequence,
    /// A body does not match the length or digest in its header.
    Body,
    /// A stated size or root differs from the recomputed tree.
    Tree(&'static str),
    /// The TypeScript and Python implementations answer this input differently.
    ReferencesDisagree(&'static str),
}

impl fmt::Display for BoardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "board structure: {self:?}")
    }
}

impl std::error::Error for BoardError {}

/// A signature line that was parsed and **not verified**.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnverifiedSignatureLine {
    pub name: String,
    /// Key hint (4 bytes) followed by the signature bytes.
    pub payload: Vec<u8>,
}

/// Text of a checkpoint note. **No signature has been checked.**
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnverifiedCheckpoint {
    pub origin: String,
    pub size: u64,
    pub root: Hash,
    pub unverified_signature_lines: Vec<UnverifiedSignatureLine>,
}

/// Result of the structure check. **Signatures were NOT checked.**
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnsignedBoardStructure {
    pub size: u64,
    pub root: Hash,
    pub unverified_checkpoints: Vec<UnverifiedCheckpoint>,
    /// Entries whose body is redacted, so it was not compared with its header.
    pub redacted: Vec<u64>,
}

/// `quietvote/v1/` then 26 lower-case base32 characters.
fn valid_origin(origin: &str) -> bool {
    origin.strip_prefix("quietvote/v1/").is_some_and(|id| {
        id.len() == 26 && id.bytes().all(|b| matches!(b, b'a'..=b'z' | b'2'..=b'7'))
    })
}

/// Strict parse of a checkpoint note. **Signature lines are not verified.**
pub fn parse_checkpoint_signatures_not_checked(
    note: &str,
    expected_origin: &str,
) -> Result<UnverifiedCheckpoint, BoardError> {
    use BoardError::{Format, ReferencesDisagree};
    if !valid_origin(expected_origin) {
        return Err(BoardError::Origin);
    }
    // Recorded, and reported only if nothing definite is wrong.
    let mut disputed = None;
    if note.len() > 1 << 20 {
        disputed = Some("note over 1 MiB");
    }
    let (body, signed) = note.split_once("\n\n").ok_or(Format("no separator"))?;
    let lines: Vec<&str> = body.split('\n').collect();
    let &[origin, size_text, root_text] = lines.as_slice() else {
        return Err(Format("note text must have three lines"));
    };
    if origin != expected_origin {
        return Err(BoardError::Origin);
    }
    let canonical = !size_text.is_empty()
        && size_text.len() <= 16
        && size_text.bytes().all(|b| b.is_ascii_digit())
        && (size_text == "0" || !size_text.starts_with('0'));
    let size = canonical
        .then(|| size_text.parse::<u64>().ok())
        .flatten()
        .filter(|&n| n <= MAX_SAFE_INTEGER as u64)
        .ok_or(Format("size is not a canonical safe decimal"))?;
    let root: Hash = base64_decode(root_text, false)
        .ok()
        .and_then(|r| r.try_into().ok())
        .ok_or(Format("root is not canonical base64 of 32 bytes"))?;
    let signed = signed
        .strip_suffix('\n')
        .ok_or(Format("note must end with a newline"))?;
    let mut signatures = Vec::new();
    for line in signed.split('\n') {
        let rest = line
            .strip_prefix("\u{2014} ")
            .ok_or(Format("bad signature line prefix"))?;
        let (name, payload) = rest.split_once(' ').ok_or(Format("bad signature line"))?;
        let payload = base64_decode(payload, false).map_err(|_| Format("bad signature payload"))?;
        // JavaScript `\s` and Python `str.isspace` differ on a few characters.
        let ts_space = |c: char| c == '\u{FEFF}' || (c != '\u{85}' && c.is_whitespace());
        let py_space = |c: char| c.is_whitespace() || ('\u{1C}'..='\u{1F}').contains(&c);
        // Python also refuses every control character anywhere in a note.
        let both_refuse = |c: char| c == '+' || (ts_space(c) && (py_space(c) || c < ' '));
        if name.is_empty() || name.chars().any(both_refuse) || payload.len() < 4 {
            return Err(Format("bad signature line"));
        }
        if name.chars().any(|c| ts_space(c) != py_space(c) || c < ' ') {
            disputed = Some("space-like or control character in signature name");
        }
        if name.len() > 255 {
            disputed = Some("signature name over 255 bytes");
        }
        if payload.len() == 4 {
            disputed = Some("signature payload of exactly 4 bytes");
        }
        if payload.len() > 8192 {
            disputed = Some("signature payload over 8192 bytes");
        }
        signatures.push(UnverifiedSignatureLine {
            name: name.to_owned(),
            payload,
        });
    }
    if signatures.len() > 128 {
        disputed = Some("more than 128 signature lines");
    }
    match disputed {
        Some(reason) => Err(ReferencesDisagree(reason)),
        None => Ok(UnverifiedCheckpoint {
            origin: origin.to_owned(),
            size,
            root,
            unverified_signature_lines: signatures,
        }),
    }
}

/// Header fields needed to bind a body. Other fields are skipped, not validated.
struct HeaderBinding<'a> {
    origin: &'a [u8],
    body_len: u64,
    body_digest: &'a [u8],
}

fn read_header(raw: &[u8]) -> Option<HeaderBinding<'_>> {
    let mut rest = raw;
    fn take<'a>(rest: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
        let (head, tail) = rest.split_at_checked(n)?;
        *rest = tail;
        Some(head)
    }
    fn number(rest: &mut &[u8], width: usize) -> Option<u64> {
        let n = take(rest, width)?
            .iter()
            .fold(0u64, |n, &b| (n << 8) | u64::from(b));
        (n <= MAX_SAFE_INTEGER as u64).then_some(n)
    }
    fn string<'a>(rest: &mut &'a [u8]) -> Option<&'a [u8]> {
        let n = number(rest, 2)? as usize;
        take(rest, n).filter(|s| std::str::from_utf8(s).is_ok())
    }
    if number(&mut rest, 2)? != 1 {
        return None;
    }
    let origin = string(&mut rest)?;
    string(&mut rest)?; // type
    take(&mut rest, 32)?; // author
    string(&mut rest)?; // author algorithm
    take(&mut rest, 16)?; // nonce
    number(&mut rest, 8)?; // created_at
    let body_len = number(&mut rest, 8)?;
    let body_digest = take(&mut rest, 32)?;
    for _ in 0..number(&mut rest, 2)? {
        number(&mut rest, 8)?;
    }
    let signature_len = number(&mut rest, 2)? as usize;
    take(&mut rest, signature_len)?;
    rest.is_empty().then_some(HeaderBinding {
        origin,
        body_len,
        body_digest,
    })
}

fn get<'a>(map: &'a BTreeMap<String, Value>, key: &str) -> Result<&'a Value, BoardError> {
    map.get(key).ok_or(BoardError::Format("missing field"))
}

fn text<'a>(map: &'a BTreeMap<String, Value>, key: &str) -> Result<&'a str, BoardError> {
    get(map, key)?
        .as_str()
        .ok_or(BoardError::Format("expected a string"))
}

fn uint(map: &BTreeMap<String, Value>, key: &str) -> Result<u64, BoardError> {
    match get(map, key)? {
        Value::Int(n) => u64::try_from(*n).map_err(|_| BoardError::Format("negative number")),
        _ => Err(BoardError::Format("expected a number")),
    }
}

fn array<'a>(map: &'a BTreeMap<String, Value>, key: &str) -> Result<&'a [Value], BoardError> {
    match get(map, key)? {
        Value::Array(items) => Ok(items),
        _ => Err(BoardError::Format("expected an array")),
    }
}

fn object(value: &Value) -> Result<&BTreeMap<String, Value>, BoardError> {
    match value {
        Value::Object(map) => Ok(map),
        _ => Err(BoardError::Format("expected an object")),
    }
}

/// Recompute leaf hashes, size and root of a `qv-bundle/v1` JSON export (at most
/// 1 MiB) and compare them with what the export and its checkpoint notes state.
///
/// **Signatures are NOT checked.** See the module documentation.
pub fn check_board_structure_signatures_not_checked(
    export: &[u8],
    expected_origin: &str,
) -> Result<UnsignedBoardStructure, BoardError> {
    use BoardError::{Body, Format, Origin, ReferencesDisagree, Sequence, Tree};
    let doc = qvjson::parse_transport(export).map_err(|_| Format("not bounded strict JSON"))?;
    let board = object(&doc)?;
    for key in EXPORT_FIELDS {
        get(board, key)?;
    }
    if text(board, "format")? != "qv-bundle/v1" || text(board, "spec")? != "QV-18" {
        return Err(Format("unknown export format"));
    }
    if !valid_origin(expected_origin) || text(board, "origin")? != expected_origin {
        return Err(Origin);
    }
    if board.len() > EXPORT_FIELDS.len() {
        return Err(ReferencesDisagree("extra export field"));
    }
    let mut listed = BTreeSet::new();
    for item in array(board, "redactions")? {
        listed.insert(uint(object(item)?, "seq")?);
    }
    let entries = array(board, "entries")?;
    let size = entries.len() as u64;
    if uint(board, "tree_size")? != size {
        return Err(Tree("tree_size differs from the entry count"));
    }
    let mut leaves = Vec::with_capacity(entries.len());
    let mut redacted = Vec::new();
    for (seq, item) in (0u64..).zip(entries) {
        let entry = object(item)?;
        if entry.len() > 3 {
            return Err(ReferencesDisagree("extra entry field"));
        }
        if uint(entry, "seq")? != seq {
            return Err(Sequence);
        }
        let header = base64_decode(text(entry, "header_b64u")?, true)
            .ok()
            .filter(|h| h.len() <= MAX_HEADER_BYTES)
            .ok_or(Format("bad header encoding"))?;
        let binding = read_header(&header).ok_or(Format("header does not parse"))?;
        if binding.origin != expected_origin.as_bytes() {
            return Err(Origin);
        }
        match get(entry, "body_b64u")? {
            Value::Null if listed.contains(&seq) => redacted.push(seq),
            Value::Null => return Err(Format("redaction not listed")),
            Value::String(encoded) => {
                let body = base64_decode(encoded, true).map_err(|_| Format("bad body encoding"))?;
                let digest = sha256(&[b"qv/body/v1\0".as_slice(), body.as_slice()].concat());
                if body.len() as u64 != binding.body_len || digest != binding.body_digest {
                    return Err(Body);
                }
            }
            _ => return Err(Format("bad body")),
        }
        leaves.push(leaf_hash(&header));
    }
    let root = tree_hash(&leaves);
    if base64_decode(text(board, "root_b64")?, false)
        .ok()
        .as_deref()
        != Some(root.as_slice())
    {
        return Err(Tree("root_b64 differs from the recomputed root"));
    }
    let mut checkpoints = Vec::new();
    for note in array(board, "checkpoints")? {
        let note = note.as_str().ok_or(Format("checkpoint is not text"))?;
        let checkpoint = parse_checkpoint_signatures_not_checked(note, expected_origin)?;
        // A size past the end has no prefix root and so cannot match.
        let prefix = usize::try_from(checkpoint.size)
            .ok()
            .and_then(|n| leaves.get(..n));
        if prefix.map(tree_hash) != Some(checkpoint.root) {
            return Err(Tree("checkpoint is not a prefix of this log"));
        }
        checkpoints.push(checkpoint);
    }
    if !checkpoints.iter().any(|c| c.size == size) {
        return Err(Tree("no checkpoint note covers the full log"));
    }
    Ok(UnsignedBoardStructure {
        size,
        root,
        unverified_checkpoints: checkpoints,
        redacted,
    })
}
