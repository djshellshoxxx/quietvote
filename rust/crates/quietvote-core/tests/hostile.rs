use quietvote_core::encoding::hex_decode;
use quietvote_core::qvjson::{self, Value, MAX_INPUT_BYTES};
use quietvote_core::{CoreError, Unsupported};

fn code(input: &[u8]) -> &'static str {
    match qvjson::parse(input) {
        Ok(_) => "ok",
        Err(e) => e.wire_code(),
    }
}

#[test]
fn strict_rejections() {
    for bad in [
        &b"\xef\xbb\xbf{}"[..],
        b"\"\xff\"",
        b"",
        b"{\"a\":1,\"\\u0061\":2}",
        b"[1,]",
        b"{\"a\":1,}",
        b"{a:1}",
        b"-",
        b"-01",
        b"+1",
        b"1.",
        b"-9007199254740992",
        b"99999999999999999999",
        b"NaN",
        b"null",
        b"\"\\udc00\"",
        b"\"\\ud800\\u0041\"",
        b"\"\\x\"",
        b"\"\\u12g4\"",
        b"\"\\u+123\"",
        b"\"abc",
        b"tru",
    ] {
        assert_eq!(code(bad), "E_PARSE", "{:?}", String::from_utf8_lossy(bad));
    }
}

#[test]
fn bounds() {
    let nested = |n: usize| [vec![b'['; n], vec![b']'; n]].concat();
    assert_eq!(code(&nested(33)), "ok");
    assert_eq!(code(&nested(34)), "E_PARSE");
    assert_eq!(code(&vec![b'['; MAX_INPUT_BYTES]), "E_PARSE");
    assert_eq!(code(&vec![b' '; MAX_INPUT_BYTES + 1]), "E_PARSE");
    assert_eq!(code(b"-9007199254740991"), "ok");
}

#[test]
fn unproven_nfc_is_unsupported_not_accepted() {
    let unsupported = Err(CoreError::Unsupported(Unsupported::UnprovenNfc));
    // Decomposed, composition-excluded singleton, combining mark, conjoining jamo.
    for text in ["e\u{301}", "\u{212B}", "\u{340}", "\u{1100}\u{1161}"] {
        let quoted = format!("\"{text}\"");
        assert_eq!(qvjson::parse(quoted.as_bytes()), unsupported);
        assert_eq!(
            qvjson::canonicalize(&Value::String(text.to_owned())),
            Err(CoreError::Unsupported(Unsupported::UnprovenNfc))
        );
    }
    // A definite rejection wins over "unsupported".
    assert_eq!(code("[\"e\u{301}\",1.5]".as_bytes()), "E_PARSE");
}

#[test]
fn canonicalize_refuses_out_of_profile_values() {
    assert!(qvjson::canonicalize(&Value::Null).is_err());
    assert!(qvjson::canonicalize(&Value::Int(i64::MIN)).is_err());
    let deep = (0..40).fold(Value::Bool(true), |v, _| Value::Array(vec![v]));
    assert!(qvjson::canonicalize(&deep).is_err());
}

#[test]
fn hex_is_strict() {
    for bad in ["0", "0A", "zz", " 00", "0x00", "é0"] {
        assert!(hex_decode(bad).is_err(), "{bad}");
    }
    assert_eq!(hex_decode(""), Ok(Vec::new()));
}

#[test]
fn seeded_arbitrary_input_never_panics_and_round_trips() {
    const ALPHABET: &[&[u8]] = &[
        b"{",
        b"}",
        b"[",
        b"]",
        b",",
        b":",
        b"\"",
        b"\\",
        b"u",
        b"d8",
        b"00",
        b"0",
        b"1",
        b"-",
        b".",
        b"e",
        b" ",
        b"true",
        b"null",
        b"a",
        b"\xc3\xa9",
        b"\xcc\x81",
        b"\xff",
        b"\x01",
    ];
    let mut state = 0x5156_2d52_5553_5401u64;
    let mut next = |n: u64| {
        state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        (z ^ (z >> 31)) % n
    };
    let mut accepted = 0;
    for _ in 0..20_000 {
        let mut input = Vec::new();
        for _ in 0..next(24) {
            input.extend_from_slice(ALPHABET[next(ALPHABET.len() as u64) as usize]);
        }
        let _ = qvjson::parse_transport(&input);
        if let Ok(value) = qvjson::parse(&input) {
            let canonical = qvjson::canonicalize(&value).expect("parsed value serialises");
            assert_eq!(qvjson::parse(canonical.as_bytes()), Ok(value));
            accepted += 1;
        }
    }
    assert!(accepted > 0);
}
