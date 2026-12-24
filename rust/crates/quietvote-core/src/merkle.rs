//! RFC 9162 s2.1 tree hash and proof checks, plus the voter-roll leaf hashing.
//!
//! A proof check shows a tree path only. The caller must authenticate size and
//! root; no checkpoint signature is checked here.

use sha2::{Digest, Sha256};

use crate::encoding::u32_be;
use crate::framed::sha256;
use crate::CoreError;

pub type Hash = [u8; 32];

const MAX_TREE_SIZE: u64 = (1 << 53) - 1;
const MAX_PROOF_NODES: usize = 64;

pub fn leaf_hash(data: &[u8]) -> Hash {
    let mut h = Sha256::new();
    h.update([0u8]);
    h.update(data);
    h.finalize().into()
}

pub fn node_hash(left: &Hash, right: &Hash) -> Hash {
    let mut h = Sha256::new();
    h.update([1u8]);
    h.update(left);
    h.update(right);
    h.finalize().into()
}

/// Merkle tree hash over already-hashed leaves.
pub fn tree_hash(leaf_hashes: &[Hash]) -> Hash {
    match leaf_hashes {
        [] => sha256(b""),
        [only] => *only,
        [first, _, ..] => {
            // Largest power of two strictly below the length.
            let k = 1usize << (usize::BITS - 1 - (leaf_hashes.len() - 1).leading_zeros());
            match leaf_hashes.split_at_checked(k) {
                Some((left, right)) => node_hash(&tree_hash(left), &tree_hash(right)),
                None => *first,
            }
        }
    }
}

/// RFC 9162 s2.1.3.2. `leaf` is already a leaf hash. Fails closed.
pub fn verify_inclusion(leaf: &Hash, index: u64, size: u64, path: &[Hash], root: &Hash) -> bool {
    if index >= size || size > MAX_TREE_SIZE || path.len() > MAX_PROOF_NODES {
        return false;
    }
    let (mut node, mut last) = (index, size - 1);
    let mut acc = *leaf;
    for sibling in path {
        if last == 0 {
            return false;
        }
        if node & 1 == 1 || node == last {
            acc = node_hash(sibling, &acc);
            while node != 0 && node & 1 == 0 {
                node >>= 1;
                last >>= 1;
            }
        } else {
            acc = node_hash(&acc, sibling);
        }
        node >>= 1;
        last >>= 1;
    }
    last == 0 && acc == *root
}

/// RFC 9162 s2.1.4.2 with the QV-18 s7.3 boundary rules (as the Python verifier).
pub fn verify_consistency(
    old_size: u64,
    new_size: u64,
    old_root: &Hash,
    new_root: &Hash,
    path: &[Hash],
) -> bool {
    if old_size > new_size || new_size > MAX_TREE_SIZE || path.len() > MAX_PROOF_NODES {
        return false;
    }
    if old_size == 0 {
        let empty = sha256(b"");
        return path.is_empty() && *old_root == empty && (new_size != 0 || *new_root == empty);
    }
    if old_size == new_size {
        return path.is_empty() && old_root == new_root;
    }
    let Some((first, rest)) = path.split_first() else {
        return false;
    };
    let (mut old, mut new) = (old_size - 1, new_size - 1);
    while old & 1 == 1 {
        old >>= 1;
        new >>= 1;
    }
    // A power-of-two old tree is itself the first node of the proof.
    let (mut old_acc, siblings) = if old_size.is_power_of_two() {
        (*old_root, path)
    } else {
        (*first, rest)
    };
    let mut new_acc = old_acc;
    for sibling in siblings {
        if new == 0 {
            return false;
        }
        if old & 1 == 1 || old == new {
            old_acc = node_hash(sibling, &old_acc);
            new_acc = node_hash(sibling, &new_acc);
            while old != 0 && old & 1 == 0 {
                old >>= 1;
                new >>= 1;
            }
        } else {
            new_acc = node_hash(&new_acc, sibling);
        }
        old >>= 1;
        new >>= 1;
    }
    new == 0 && old_acc == *old_root && new_acc == *new_root
}

/// Hashing part of the QV-16 s5.6.2 roll root: `(root, leaf_hashes)`.
///
/// Checks length, order and duplicates. It does **not** check that a key is a
/// valid, canonical, full-order Ed25519 key, so it is not a roll validator and
/// the adapter does not offer `roll.merkle_root`.
pub fn roll_hashes_unchecked_keys(voter_pks: &[Vec<u8>]) -> Result<(Hash, Vec<Hash>), CoreError> {
    let mut previous: Option<&[u8]> = None;
    let mut leaves = Vec::with_capacity(voter_pks.len());
    for pk in voter_pks {
        if pk.len() != 32 {
            return Err(CoreError::Roll("voter key is not 32 bytes"));
        }
        if previous.is_some_and(|p| p >= pk.as_slice()) {
            return Err(CoreError::Roll("duplicate or unsorted voter key"));
        }
        previous = Some(pk);
        let mut data = pk.clone();
        data.extend_from_slice(&u32_be(1));
        leaves.push(leaf_hash(&data));
    }
    Ok((tree_hash(&leaves), leaves))
}
