use super::{Entry, Sense};
use anyhow::Context;
use std::collections::HashSet;

mod quotes;
use quotes::{authors, definitions};
use std::path::Path;

/// Reads the LEME plain text of Johnson's Dictionary of the English Language (1755), lexicon 1345.
pub fn parse(input: &Path) -> anyhow::Result<Vec<Entry>> {
    let text =
        std::fs::read_to_string(input).with_context(|| format!("reading {}", input.display()))?;
    Ok(parse_text(&text))
}

/// A line break inside a word is marked with this soft hyphen.
const SOFT_HYPHEN: char = '\u{ad}';

/// An etymology that has not closed after this many lines is read as one whose bracket is missing.
const MAX_BRACKET_LINES: usize = 20;

const POS: &[&str] = &[
    "n. s.",
    "v. a.",
    "v. n.",
    "adj.",
    "adv.",
    "prep.",
    "conj.",
    "interj.",
    "pron.",
    "participial adj.",
    "particip. adj.",
    "n.",
    "v.",
];

struct Raw<'a> {
    head: Head<'a>,
    body: Vec<&'a str>,
    /// The next headword follows in the same paragraph.
    joins_next: bool,
}

fn parse_text(text: &str) -> Vec<Entry> {
    let lines = joined_lines(text);
    let start = lines
        .windows(2)
        .position(|w| w[0].trim() == "A GENERAL" && w[1].trim() == "DICTIONARY")
        .unwrap_or(0);
    let lines = &lines[start..];
    let authors = authors(lines);
    let mut raw: Vec<Raw> = Vec::new();
    for para in paragraphs(lines) {
        for (i, line) in para.iter().enumerate() {
            if is_page_header(line) {
                continue;
            }
            let opens = head(line).filter(|h| i == 0 || opens_entry(h.rest) && !h.titled);
            match opens {
                Some(h) => {
                    if i > 0
                        && let Some(last) = raw.last_mut()
                    {
                        last.joins_next = is_bare(&last.body);
                    }
                    let rest = h.rest;
                    raw.push(Raw {
                        head: h,
                        body: vec![rest],
                        joins_next: false,
                    });
                }
                None => {
                    if let Some(r) = raw.last_mut() {
                        r.body.push(line);
                    }
                }
            }
        }
    }
    let joins: Vec<bool> = raw.iter().map(|r| r.joins_next).collect();
    let mut entries: Vec<Entry> = raw
        .into_iter()
        .map(|r| entry(r.head.headwords, &r.body, &authors))
        .collect();
    for i in (0..entries.len().saturating_sub(1)).rev() {
        if joins[i]
            && entries[i].senses.is_empty()
            && !entries[i + 1].senses.is_empty()
            && shares_stem(&entries[i].headwords[0], &entries[i + 1].headwords[0])
        {
            entries[i].text = entries[i + 1].text.clone();
            entries[i].senses = entries[i + 1].senses.clone();
        }
    }
    entries
}

/// Two headwords that open with the same letters, as amid and amidst do.
fn shares_stem(a: &str, b: &str) -> bool {
    let common = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count();
    let shorter = a.chars().count().min(b.chars().count());
    common >= 4 && common * 5 >= shorter * 3
}

/// The text's lines, with a word broken at a line end put back together.
fn joined_lines(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut carry = false;
    for line in text.lines() {
        let line = line.trim_end();
        match out.last_mut() {
            Some(last) if carry && !line.is_empty() => {
                let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
                last.push_str(word);
                if !rest.is_empty() {
                    last.push(' ');
                    last.push_str(rest);
                }
            }
            _ => out.push(line.to_string()),
        }
        carry = false;
        if let Some(last) = out.last_mut()
            && last.ends_with(SOFT_HYPHEN)
        {
            last.pop();
            carry = true;
        }
    }
    out
}

fn paragraphs(lines: &[String]) -> Vec<Vec<&str>> {
    let mut out = Vec::new();
    let mut cur = Vec::new();
    for l in lines {
        if l.trim().is_empty() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(l.as_str());
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// The running head of a page, the first letters of its first word.
fn is_page_header(line: &str) -> bool {
    let t = line.trim();
    (1..=4).contains(&t.chars().count()) && t.chars().all(|c| c.is_ascii_uppercase())
}

/// Text after a headword that starts with a part of speech or an etymology.
fn opens_entry(rest: &str) -> bool {
    rest.starts_with('[') || POS.iter().any(|p| rest.starts_with(p))
}

/// An entry body that has nothing yet but a part of speech and an etymology.
fn is_bare(body: &[&str]) -> bool {
    let joined = strip_brackets(&body.join("\n"));
    let t = joined.trim_start();
    let t = POS.iter().find_map(|p| t.strip_prefix(p)).unwrap_or(t);
    !t.chars().any(char::is_alphabetic)
}

struct Head<'a> {
    headwords: Vec<String>,
    rest: &'a str,
    /// The headword is a capitalised word, not one in capitals.
    titled: bool,
}

fn is_stress_mark(c: char) -> bool {
    matches!(c, '\'' | '\u{2019}' | '\u{2018}')
}

/// A headword token in capitals, ignoring its stress mark and a trailing comma or full stop.
fn is_caps_word(tok: &str) -> bool {
    let t = tok.trim_end_matches([',', '.']);
    let letters = t.chars().filter(|c| c.is_alphabetic()).count();
    letters >= 1
        && t.chars()
            .all(|c| (c.is_alphabetic() && !c.is_lowercase()) || is_stress_mark(c) || c == '-')
        && (letters >= 2 || tok.len() > t.len())
}

/// A capitalised word closed by a full stop, such as "To." and "No.", whose headwords are not in capitals.
fn is_title_word(tok: &str) -> bool {
    tok.strip_suffix('.').is_some_and(|t| {
        t.chars().next().is_some_and(char::is_uppercase)
            && t.chars()
                .skip(1)
                .all(|c| c.is_alphabetic() && c.is_lowercase())
    })
}

/// A lower-case alternate such as "or roper.", read only when an entry's part of speech or
/// etymology follows it. Returns the alternate and the text after it.
fn lowercase_alternate(rest: &str) -> Option<(String, &str)> {
    let mut at = rest;
    let mut words = Vec::new();
    for _ in 0..3 {
        at = at.trim_start();
        let end = at.find(char::is_whitespace).unwrap_or(at.len());
        let tok = &at[..end];
        let word = tok.trim_end_matches([',', '.']);
        if word.is_empty() || !word.chars().all(|c| c.is_lowercase() || c == '-') {
            return None;
        }
        words.push(word.to_string());
        at = &at[end..];
        if tok.ends_with(['.', ',']) {
            return opens_entry(at.trim_start()).then(|| (words.join(" "), at.trim_start()));
        }
    }
    None
}

/// The headwords a paragraph opens with, and the text after them.
fn head(line: &str) -> Option<Head<'_>> {
    let mut rest = line.trim_start();
    let mut words: Vec<Vec<String>> = Vec::new();
    let mut current: Vec<String> = Vec::new();
    let mut first = true;
    let mut titled = false;
    loop {
        rest = rest.trim_start();
        if first && let Some(r) = rest.strip_prefix("To ") {
            rest = r.trim_start();
        }
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let tok = &rest[..end];
        if tok.is_empty() {
            break;
        }
        if first {
            let after = &rest[tok.len()..];
            let lone = tok.chars().filter(|c| c.is_alphabetic()).count() == 1;
            let is_titled = is_title_word(tok) && opens_entry(after.trim_start());
            let capped = is_caps_word(tok)
                && !(lone && !(tok.ends_with([',', '.']) || after.starts_with("  ")));
            if !is_titled && !capped {
                return None;
            }
            titled = !capped;
            first = false;
        } else if tok == "or" && !current.is_empty() {
            words.push(std::mem::take(&mut current));
            rest = rest[end..].trim_start();
            if let Some(r) = rest.strip_prefix("To ") {
                rest = r;
            }
            let next = rest.split_whitespace().next().unwrap_or("");
            if !next.chars().next().is_some_and(char::is_uppercase)
                && let Some((alt, after)) = lowercase_alternate(rest)
            {
                words.push(vec![alt]);
                rest = after;
                break;
            }
            continue;
        } else if !tok.chars().next().is_some_and(char::is_uppercase) {
            break;
        }
        let ended = tok.ends_with(['.', ',']);
        current.push(tok.trim_end_matches([',', '.']).to_string());
        rest = &rest[tok.len()..];
        if ended {
            let next = rest.split_whitespace().next().unwrap_or("");
            if tok.ends_with(',') && (next == "or" || is_caps_word(next)) {
                if next != "or" {
                    words.push(std::mem::take(&mut current));
                }
                continue;
            }
            break;
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    if words.is_empty() {
        return None;
    }
    let rest = rest.trim_start();
    let contracted = looks_contracted(rest);
    Some(Head {
        headwords: words
            .iter()
            .map(|w| {
                w.iter()
                    .map(|t| clean_token(t, contracted))
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect(),
        rest,
        titled,
    })
}

/// Whether the text after a short headword says it is a contraction, which makes its apostrophe a
/// letter of the word and not a stress mark.
fn looks_contracted(rest: &str) -> bool {
    let t = rest.trim_start();
    let t = POS
        .iter()
        .find_map(|p| t.strip_prefix(p))
        .unwrap_or(t)
        .trim_start();
    [
        "Contract",
        "contract",
        "A contraction",
        "the poetical contraction",
    ]
    .iter()
    .any(|p| t.starts_with(p))
}

/// A headword token lowercased. A stress mark is dropped. A mark in a contraction stays, and so does
/// one between a consonant and a last S or T, a possessive.
fn clean_token(tok: &str, contracted: bool) -> String {
    let chars: Vec<char> = tok.chars().collect();
    let short = chars.iter().filter(|c| c.is_alphabetic()).count() <= 6;
    let mut out = String::with_capacity(chars.len());
    for (i, &c) in chars.iter().enumerate() {
        let tail = chars[i + 1..]
            .iter()
            .take_while(|c| c.is_alphabetic())
            .count();
        let vowel_before = i > 0 && "aeiouyAEIOUY".contains(chars[i - 1]);
        let possessive = tail == 1 && matches!(chars.get(i + 1), Some('S' | 'T' | 's' | 't'));
        let stress = is_stress_mark(c) && i > 0 && (vowel_before || !possessive);
        if !(stress && !(contracted && short)) {
            out.extend(c.to_lowercase());
        }
    }
    out
}

fn entry(headwords: Vec<String>, body: &[&str], authors: &HashSet<String>) -> Entry {
    let joined = body.join("\n");
    let stripped = strip_brackets(&joined);
    let mut lines: Vec<&str> = stripped.lines().collect();
    let pos = lines
        .first()
        .and_then(|l| POS.iter().find(|p| l.trim_start().starts_with(**p)))
        .map(|p| p.to_string());
    if let (Some(p), Some(first)) = (&pos, lines.first_mut()) {
        *first = first.trim_start()[p.len()..].trim_start();
    }
    let mut text = String::new();
    let mut senses = Vec::new();
    for (def, lead) in definitions(&lines, authors) {
        let start = text.len();
        text.push_str(&def);
        senses.push(Sense {
            pos: pos.clone(),
            range: start..text.len(),
            label: lead,
        });
        text.push('\n');
    }
    Entry {
        headwords,
        text,
        senses,
        hidden: Vec::new(),
        unlinked: Vec::new(),
    }
}

/// Drops the bracketed etymologies and usage labels, which can run over several lines. One that
/// never closes is dropped to the end of its line, and the lines after it stay. A closing bracket
/// with no opening one is dropped.
fn strip_brackets(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find(['[', ']']) {
        out.push_str(&rest[..at]);
        rest = if rest[at..].starts_with(']') {
            &rest[at + 1..]
        } else {
            match closing(&rest[at..]) {
                Some(len) => &rest[at + len..],
                None => rest[at..].find('\n').map_or("", |i| &rest[at + i..]),
            }
        };
    }
    out.push_str(rest);
    out
}

/// The length of the bracketed run `s` opens with, if it closes soon enough.
fn closing(s: &str) -> Option<usize> {
    let (mut depth, mut lines) = (0u32, 0);
    for (i, c) in s.char_indices() {
        match c {
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i + 1);
                }
            }
            '\n' => {
                lines += 1;
                if lines > MAX_BRACKET_LINES {
                    return None;
                }
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests;
