//! Strict QV-JSON parser and RFC 8785 serialiser (QV-16 s5.5).
//!
//! NFC limit: see [`crate::Unsupported::UnprovenNfc`]. Text outside a small
//! provably-NFC set is refused as unsupported, so this is not the full profile.

use std::collections::BTreeMap;

use crate::nfc::provably_nfc;
use crate::{CoreError, Unsupported};

pub const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;
/// Same depth rule as the TypeScript parser: the root is depth 0.
pub const MAX_DEPTH: usize = 32;
pub const MAX_INPUT_BYTES: usize = 1 << 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    /// Accepted by [`parse_transport`] only. Never part of QV-JSON.
    Null,
    Bool(bool),
    Int(i64),
    String(String),
    Array(Vec<Value>),
    Object(BTreeMap<String, Value>),
}

impl Value {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(s) => Some(s),
            _ => None,
        }
    }
}

/// Parse under the QV-JSON profile.
pub fn parse(input: &[u8]) -> Result<Value, CoreError> {
    parse_with_limit(input, MAX_INPUT_BYTES)
}

/// Parse under the QV-JSON profile with an explicit caller byte bound.
pub(crate) fn parse_with_limit(input: &[u8], max_bytes: usize) -> Result<Value, CoreError> {
    let (value, unproven) = run(input, false, max_bytes)?;
    // Checked last, so a definite structural rejection wins over "unsupported".
    if unproven {
        return Err(CoreError::Unsupported(Unsupported::UnprovenNfc));
    }
    Ok(value)
}

/// Parse an adapter request line: as [`parse`], but `null` is allowed and no
/// NFC rule applies. Never use it for protocol artifacts.
pub fn parse_transport(input: &[u8]) -> Result<Value, CoreError> {
    run(input, true, MAX_INPUT_BYTES).map(|(value, _)| value)
}

fn run(input: &[u8], transport: bool, max_bytes: usize) -> Result<(Value, bool), CoreError> {
    if input.len() > max_bytes {
        return Err(CoreError::Parse("input too large"));
    }
    let text = std::str::from_utf8(input).map_err(|_| CoreError::Parse("invalid UTF-8"))?;
    let mut p = Parser {
        text,
        pos: 0,
        transport,
        unproven: false,
    };
    let value = p.value(0)?;
    p.ws();
    if p.pos != text.len() {
        return Err(CoreError::Parse("trailing data"));
    }
    Ok((value, p.unproven))
}

struct Parser<'a> {
    text: &'a str,
    /// Byte offset; always on a character boundary.
    pos: usize,
    transport: bool,
    unproven: bool,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.pos).copied()
    }

    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn eat(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        if found {
            self.pos += 1;
        }
        found
    }

    fn literal(&mut self, word: &str) -> bool {
        let found = self
            .text
            .as_bytes()
            .get(self.pos..)
            .is_some_and(|rest| rest.starts_with(word.as_bytes()));
        if found {
            self.pos += word.len();
        }
        found
    }

    fn value(&mut self, depth: usize) -> Result<Value, CoreError> {
        if depth > MAX_DEPTH {
            return Err(CoreError::Parse("nesting too deep"));
        }
        self.ws();
        match self.peek() {
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => self.string().map(Value::String),
            Some(b'-' | b'0'..=b'9') => self.integer(),
            _ if self.literal("true") => Ok(Value::Bool(true)),
            _ if self.literal("false") => Ok(Value::Bool(false)),
            _ if self.transport && self.literal("null") => Ok(Value::Null),
            _ => Err(CoreError::Parse("unexpected token")),
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, CoreError> {
        self.pos += 1;
        let mut map = BTreeMap::new();
        self.ws();
        if self.eat(b'}') {
            return Ok(Value::Object(map));
        }
        loop {
            self.ws();
            let key = self.string()?;
            if map.contains_key(&key) {
                return Err(CoreError::Parse("duplicate key"));
            }
            self.ws();
            if !self.eat(b':') {
                return Err(CoreError::Parse("expected ':'"));
            }
            let value = self.value(depth + 1)?;
            map.insert(key, value);
            self.ws();
            if self.eat(b'}') {
                return Ok(Value::Object(map));
            }
            if !self.eat(b',') {
                return Err(CoreError::Parse("expected ',' or '}'"));
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, CoreError> {
        self.pos += 1;
        let mut items = Vec::new();
        self.ws();
        if self.eat(b']') {
            return Ok(Value::Array(items));
        }
        loop {
            items.push(self.value(depth + 1)?);
            self.ws();
            if self.eat(b']') {
                return Ok(Value::Array(items));
            }
            if !self.eat(b',') {
                return Err(CoreError::Parse("expected ',' or ']'"));
            }
        }
    }

    fn integer(&mut self) -> Result<Value, CoreError> {
        let start = self.pos;
        let negative = self.eat(b'-');
        let digits = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        let body = self
            .text
            .get(digits..self.pos)
            .ok_or(CoreError::Parse("bad number"))?;
        if body.is_empty() || (body.len() > 1 && body.starts_with('0')) {
            return Err(CoreError::Parse("bad number"));
        }
        if matches!(self.peek(), Some(b'.' | b'e' | b'E')) {
            return Err(CoreError::Parse("fractions and exponents are not allowed"));
        }
        if negative && body == "0" {
            return Err(CoreError::Parse("negative zero is not allowed"));
        }
        let raw = self
            .text
            .get(start..self.pos)
            .ok_or(CoreError::Parse("bad number"))?;
        match raw.parse::<i64>() {
            Ok(n) if (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&n) => Ok(Value::Int(n)),
            _ => Err(CoreError::Parse("integer outside the safe range")),
        }
    }

    fn next_char(&mut self) -> Result<char, CoreError> {
        let c = self
            .text
            .get(self.pos..)
            .and_then(|rest| rest.chars().next())
            .ok_or(CoreError::Parse("unterminated string"))?;
        self.pos += c.len_utf8();
        Ok(c)
    }

    fn string(&mut self) -> Result<String, CoreError> {
        if !self.eat(b'"') {
            return Err(CoreError::Parse("expected string"));
        }
        let mut out = String::new();
        loop {
            match self.next_char()? {
                '"' => break,
                '\\' => out.push(self.escape()?),
                c if c < ' ' => return Err(CoreError::Parse("control character in string")),
                c => out.push(c),
            }
        }
        if !provably_nfc(&out) {
            self.unproven = true;
        }
        Ok(out)
    }

    fn escape(&mut self) -> Result<char, CoreError> {
        Ok(match self.next_char()? {
            '"' => '"',
            '\\' => '\\',
            '/' => '/',
            'b' => '\u{8}',
            'f' => '\u{c}',
            'n' => '\n',
            'r' => '\r',
            't' => '\t',
            'u' => {
                let mut code = u32::from(self.code_unit()?);
                if (0xD800..0xDC00).contains(&code) {
                    if !self.literal("\\u") {
                        return Err(CoreError::Parse("lone surrogate"));
                    }
                    let low = u32::from(self.code_unit()?);
                    if !(0xDC00..0xE000).contains(&low) {
                        return Err(CoreError::Parse("lone surrogate"));
                    }
                    code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
                }
                // Fails only for a lone low surrogate here.
                char::from_u32(code).ok_or(CoreError::Parse("lone surrogate"))?
            }
            _ => return Err(CoreError::Parse("bad escape")),
        })
    }

    fn code_unit(&mut self) -> Result<u16, CoreError> {
        let mut unit = 0u16;
        for _ in 0..4 {
            let digit = self
                .next_char()?
                .to_digit(16)
                .ok_or(CoreError::Parse("bad \\u escape"))?;
            unit = (unit << 4) | digit as u16;
        }
        Ok(unit)
    }
}

/// RFC 8785 serialisation. Refuses anything [`parse`] would refuse.
pub fn canonicalize(value: &Value) -> Result<String, CoreError> {
    let mut out = String::new();
    write_value(value, 0, &mut out)?;
    Ok(out)
}

fn write_value(value: &Value, depth: usize, out: &mut String) -> Result<(), CoreError> {
    if depth > MAX_DEPTH {
        return Err(CoreError::Parse("nesting too deep"));
    }
    match value {
        Value::Null => return Err(CoreError::Parse("null is not allowed")),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Int(n) => {
            if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(n) {
                return Err(CoreError::Parse("integer outside the safe range"));
            }
            out.push_str(&n.to_string());
        }
        Value::String(s) => write_string(s, out)?,
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_value(item, depth + 1, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            // RFC 8785 orders by UTF-16 code units, not by UTF-8 bytes.
            let mut entries: Vec<_> = map.iter().collect();
            entries.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            out.push('{');
            for (i, (key, item)) in entries.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_string(key, out)?;
                out.push(':');
                write_value(item, depth + 1, out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn write_string(s: &str, out: &mut String) -> Result<(), CoreError> {
    if !provably_nfc(s) {
        return Err(CoreError::Unsupported(Unsupported::UnprovenNfc));
    }
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", u32::from(c))),
            c => out.push(c),
        }
    }
    out.push('"');
    Ok(())
}
