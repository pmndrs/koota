//! Compile time helpers for the schema lines the macros emit.

/// Total length of the parts.
pub const fn len(parts: &[&str]) -> usize {
    let mut total = 0;
    let mut i = 0;
    while i < parts.len() {
        total += parts[i].len();
        i += 1;
    }
    total
}

/// Joins the parts into bytes. `N` must equal `len(parts)`.
pub const fn join<const N: usize>(parts: &[&str]) -> [u8; N] {
    let mut out = [0u8; N];
    let mut at = 0;
    let mut i = 0;
    while i < parts.len() {
        let bytes = parts[i].as_bytes();
        let mut b = 0;
        while b < bytes.len() {
            out[at] = bytes[b];
            at += 1;
            b += 1;
        }
        i += 1;
    }
    out
}

/// A stable number for a trait, derived from its path. Commands name traits by it, and the host
/// derives the same number from the same path.
pub const fn key(name: &str) -> u32 {
    // FNV-1a over the bytes of the path.
    let bytes = name.as_bytes();
    let mut hash = 0x811c_9dc5u32;
    let mut i = 0;
    while i < bytes.len() {
        hash = (hash ^ bytes[i] as u32).wrapping_mul(0x0100_0193);
        i += 1;
    }
    hash
}
