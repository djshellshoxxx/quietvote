//! Conservative NFC check without Unicode tables.
//!
//! A string made only of characters with NFC_Quick_Check=Yes and canonical
//! combining class 0 is NFC (UAX #15). Each range below holds only assigned
//! characters with both properties, which Unicode's stability policy keeps.
//! Anything else may or may not be NFC: the caller must report it as
//! unsupported, never as accepted or as invalid.

const PROVABLY_NFC: &[(char, char)] = &[
    ('\u{0000}', '\u{02FF}'),   // Basic Latin to spacing modifiers
    ('\u{0391}', '\u{03A1}'),   // Greek capitals
    ('\u{03A3}', '\u{03C9}'),   // Greek
    ('\u{0400}', '\u{045F}'),   // Cyrillic
    ('\u{0621}', '\u{064A}'),   // Arabic letters (no harakat)
    ('\u{2010}', '\u{2027}'),   // dashes and quotes
    ('\u{20A0}', '\u{20BF}'),   // currency symbols
    ('\u{3041}', '\u{3096}'),   // Hiragana
    ('\u{4E00}', '\u{9FA5}'),   // CJK unified ideographs
    ('\u{AC00}', '\u{D7A3}'),   // precomposed Hangul syllables
    ('\u{FF01}', '\u{FF5E}'),   // fullwidth ASCII
    ('\u{1F600}', '\u{1F64F}'), // emoticons
];

pub(crate) fn provably_nfc(s: &str) -> bool {
    s.chars()
        .all(|c| PROVABLY_NFC.iter().any(|&(a, b)| (a..=b).contains(&c)))
}
