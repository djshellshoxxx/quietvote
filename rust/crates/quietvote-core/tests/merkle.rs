//! Proof checks against a separate, direct transcription of the RFC 9162
//! s2.1.3.1 PATH and s2.1.4.1 PROOF definitions.

use quietvote_core::merkle::{
    leaf_hash, node_hash, tree_hash, verify_consistency, verify_inclusion, Hash,
};

const MAX: usize = 33;

fn split(n: usize) -> usize {
    let mut k = 1;
    while k * 2 < n {
        k *= 2;
    }
    k
}

fn path(m: usize, d: &[Hash]) -> Vec<Hash> {
    if d.len() == 1 {
        return Vec::new();
    }
    let k = split(d.len());
    let (mut out, other) = if m < k {
        (path(m, &d[..k]), tree_hash(&d[k..]))
    } else {
        (path(m - k, &d[k..]), tree_hash(&d[..k]))
    };
    out.push(other);
    out
}

fn proof(m: usize, d: &[Hash], known: bool) -> Vec<Hash> {
    if m == d.len() {
        return if known {
            Vec::new()
        } else {
            vec![tree_hash(d)]
        };
    }
    let k = split(d.len());
    let (mut out, other) = if m <= k {
        (proof(m, &d[..k], known), tree_hash(&d[k..]))
    } else {
        (proof(m - k, &d[k..], false), tree_hash(&d[..k]))
    };
    out.push(other);
    out
}

fn leaves() -> Vec<Hash> {
    (0..MAX as u8).map(|i| leaf_hash(&[i])).collect()
}

fn flipped(h: &Hash) -> Hash {
    let mut h = *h;
    h[0] ^= 1;
    h
}

/// Every single-node change, truncation and extension of a proof.
fn mutations(proof: &[Hash]) -> Vec<Vec<Hash>> {
    let mut out = Vec::new();
    for i in 0..proof.len() {
        let mut m = proof.to_vec();
        m[i] = flipped(&m[i]);
        out.push(m);
    }
    if !proof.is_empty() {
        out.push(proof[..proof.len() - 1].to_vec());
    }
    let mut longer = proof.to_vec();
    longer.push([0; 32]);
    out.push(longer);
    out
}

#[test]
fn tree_shape() {
    let d = leaves();
    assert_eq!(tree_hash(&d[..1]), d[0]);
    assert_eq!(
        tree_hash(&d[..3]),
        node_hash(&node_hash(&d[0], &d[1]), &d[2])
    );
}

#[test]
fn inclusion_all_small_trees() {
    let d = leaves();
    let mut cases = 0;
    for n in 1..=MAX {
        let root = tree_hash(&d[..n]);
        for i in 0..n {
            let p = path(i, &d[..n]);
            let (size, index) = (n as u64, i as u64);
            assert!(verify_inclusion(&d[i], index, size, &p, &root));
            assert!(!verify_inclusion(&flipped(&d[i]), index, size, &p, &root));
            assert!(!verify_inclusion(&d[i], size, size, &p, &root));
            for bad in mutations(&p) {
                assert!(!verify_inclusion(&d[i], index, size, &bad, &root));
            }
            cases += 1;
        }
    }
    assert_eq!(cases, MAX * (MAX + 1) / 2);
}

#[test]
fn consistency_all_small_prefix_pairs() {
    let d = leaves();
    for n in 0..=MAX {
        let new = tree_hash(&d[..n]);
        for m in 0..=n {
            let old = tree_hash(&d[..m]);
            let p = if m == 0 || m == n {
                Vec::new()
            } else {
                proof(m, &d[..n], true)
            };
            let (a, b) = (m as u64, n as u64);
            assert!(verify_consistency(a, b, &old, &new, &p), "{m} {n}");
            assert!(!verify_consistency(a, b, &flipped(&old), &new, &p));
            if m > 0 {
                assert!(!verify_consistency(a, b, &old, &flipped(&new), &p));
                for bad in mutations(&p) {
                    assert!(!verify_consistency(a, b, &old, &new, &bad));
                }
            }
            if m < n {
                assert!(!verify_consistency(b, a, &new, &old, &p));
            }
        }
    }
}

#[test]
fn hostile_sizes_fail_closed() {
    let h = [0; 32];
    assert!(!verify_inclusion(&h, 0, 1 << 53, &[], &h));
    assert!(!verify_inclusion(&h, u64::MAX, u64::MAX, &[], &h));
    assert!(!verify_inclusion(&h, 0, 2, &[h; 65], &h));
    assert!(!verify_consistency(1, 1 << 53, &h, &h, &[h]));
    assert!(!verify_consistency(3, 5, &h, &h, &[]));
}
