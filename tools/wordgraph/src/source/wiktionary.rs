use super::Entry;
use anyhow::Context;
use serde::Deserialize;
use std::io::{BufRead, BufReader};
use std::path::Path;

const SKIPPED_POS: &[&str] = &[
    "name",
    "character",
    "symbol",
    "prefix",
    "suffix",
    "infix",
    "interfix",
    "circumfix",
    "affix",
    "phrase",
    "proverb",
    "punct",
    "abbrev",
];

const SKIPPED_TAGS: &[&str] = &["misspelling", "form-of", "alt-of"];

#[derive(Deserialize)]
struct Line {
    word: String,
    #[serde(default)]
    pos: String,
    #[serde(default)]
    senses: Vec<Sense>,
}

#[derive(Deserialize)]
struct Sense {
    #[serde(default)]
    glosses: Vec<String>,
    #[serde(default)]
    form_of: Vec<Target>,
    #[serde(default)]
    alt_of: Vec<Target>,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Deserialize)]
struct Target {
    word: String,
}

/// Everything one pass over the file yields.
struct Scan {
    entries: Vec<Entry>,
    /// (inflected or alternative form, base word), sorted and deduplicated.
    forms: Vec<(String, String)>,
    malformed: usize,
}

/// Parses the kaikki.org JSONL extraction of English Wiktionary, streaming it line by line.
/// Unparseable lines are skipped and counted on stderr.
pub fn parse(input: &Path) -> anyhow::Result<Vec<Entry>> {
    let scan = scan(input)?;
    eprintln!(
        "wiktionary: {} entries, {} malformed lines skipped",
        scan.entries.len(),
        scan.malformed
    );
    Ok(scan.entries)
}

/// The (form, base) pairs from form-of and alt-of senses, for resolving inflections and variants.
#[allow(dead_code)]
pub fn form_targets(input: &Path) -> anyhow::Result<Vec<(String, String)>> {
    Ok(scan(input)?.forms)
}

fn scan(input: &Path) -> anyhow::Result<Scan> {
    let file =
        std::fs::File::open(input).with_context(|| format!("reading {}", input.display()))?;
    scan_lines(BufReader::with_capacity(1 << 20, file))
}

fn scan_lines(mut reader: impl BufRead) -> anyhow::Result<Scan> {
    let mut scan = Scan {
        entries: Vec::new(),
        forms: Vec::new(),
        malformed: 0,
    };
    let mut buf = String::new();
    loop {
        buf.clear();
        if reader.read_line(&mut buf)? == 0 {
            break;
        }
        if buf.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<Line>(&buf) {
            Ok(line) => absorb(&mut scan, line),
            Err(_) => scan.malformed += 1,
        }
    }
    scan.forms.sort_unstable();
    scan.forms.dedup();
    Ok(scan)
}

fn is_plain_word(w: &str) -> bool {
    !w.is_empty() && w.chars().all(|c| c.is_alphabetic() && !c.is_uppercase())
}

fn absorb(scan: &mut Scan, line: Line) {
    if SKIPPED_POS.contains(&line.pos.as_str()) || !is_plain_word(&line.word) {
        return;
    }
    let mut text = String::new();
    for sense in &line.senses {
        if sense.tags.iter().any(|t| t == "misspelling") {
            continue;
        }
        let target = sense.form_of.first().or(sense.alt_of.first());
        let is_form = target.is_some()
            || sense
                .tags
                .iter()
                .any(|t| SKIPPED_TAGS.contains(&t.as_str()));
        if let Some(t) = target {
            let base = t.word.trim().to_string();
            if is_plain_word(&base) && base != line.word {
                scan.forms.push((line.word.clone(), base));
            }
        }
        if is_form {
            continue;
        }
        for g in &sense.glosses {
            text.push_str(g);
            text.push(' ');
        }
    }
    if text.trim().is_empty() {
        return;
    }
    scan.entries.push(Entry {
        headwords: vec![line.word],
        text,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../../tests/fixtures/wiktionary.jsonl");

    fn fixture() -> Scan {
        scan_lines(FIXTURE.as_bytes()).unwrap()
    }

    fn text_of<'a>(s: &'a Scan, w: &str) -> Vec<&'a str> {
        s.entries
            .iter()
            .filter(|e| e.headwords[0] == w)
            .map(|e| e.text.as_str())
            .collect()
    }

    #[test]
    fn keeps_each_pos_of_a_word_as_its_own_entry() {
        let s = fixture();
        let bark = text_of(&s, "bark");
        assert_eq!(bark.len(), 2);
        assert!(bark[0].contains("sound made by a dog"));
        assert!(bark[0].contains("outer covering of a tree"));
        assert!(bark[1].contains("To make the sound of a dog"));
    }

    #[test]
    fn skips_form_of_and_alt_of_only_entries() {
        let s = fixture();
        assert!(text_of(&s, "dogs").is_empty());
        assert!(text_of(&s, "colour").is_empty());
    }

    #[test]
    fn drops_only_the_form_of_sense_of_a_mixed_entry() {
        let s = fixture();
        let saw = text_of(&s, "saw");
        assert_eq!(saw.len(), 2);
        assert!(saw[0].contains("toothed blade"));
        assert!(saw[1].contains("To cut"));
        assert!(saw.iter().all(|t| !t.contains("past tense")));
    }

    #[test]
    fn skips_misspellings_and_unwanted_pos_and_headwords() {
        let s = fixture();
        for w in ["recieve", "paris", "un", "kick the bucket", "ing", "Paris"] {
            assert!(text_of(&s, w).is_empty(), "{w}");
        }
    }

    #[test]
    fn records_form_targets() {
        let s = fixture();
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert!(s.forms.contains(&pair("dogs", "dog")));
        assert!(s.forms.contains(&pair("colour", "color")));
        assert!(s.forms.contains(&pair("saw", "see")));
        assert!(!s.forms.iter().any(|(f, _)| f == "recieve"));
    }

    #[test]
    fn counts_malformed_lines_and_continues() {
        let s = fixture();
        assert_eq!(s.malformed, 1);
        assert!(!text_of(&s, "dog").is_empty());
        assert!(!text_of(&s, "zebra").is_empty());
    }

    #[test]
    fn parse_reads_a_file_from_disk() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/wiktionary.jsonl");
        let entries = parse(&path).unwrap();
        assert_eq!(entries.len(), fixture().entries.len());
        assert!(parse(&path.with_extension("missing")).is_err());
    }
}
