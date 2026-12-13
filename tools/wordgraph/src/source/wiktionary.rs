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
    #[serde(default)]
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
    let scan = scan(input, false)?;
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
    Ok(scan(input, true)?.forms)
}

fn scan(input: &Path, collect_forms: bool) -> anyhow::Result<Scan> {
    let file =
        std::fs::File::open(input).with_context(|| format!("reading {}", input.display()))?;
    scan_lines(BufReader::with_capacity(1 << 20, file), collect_forms)
}

fn scan_lines(mut reader: impl BufRead, collect_forms: bool) -> anyhow::Result<Scan> {
    let mut scan = Scan {
        entries: Vec::new(),
        forms: Vec::new(),
        malformed: 0,
    };
    let mut buf = Vec::new();
    loop {
        buf.clear();
        if reader.read_until(b'\n', &mut buf)? == 0 {
            break;
        }
        if buf.trim_ascii().is_empty() {
            continue;
        }
        match serde_json::from_slice::<Line>(&buf) {
            Ok(line) => absorb(&mut scan, line, collect_forms),
            Err(_) => scan.malformed += 1,
        }
    }
    scan.forms.sort_unstable();
    scan.forms.dedup();
    Ok(scan)
}

fn is_plain_word(w: &str) -> bool {
    !w.is_empty() && w.chars().all(char::is_alphabetic)
}

fn absorb(scan: &mut Scan, line: Line, collect_forms: bool) {
    if SKIPPED_POS.contains(&line.pos.as_str()) || !is_plain_word(&line.word) {
        return;
    }
    let mut text = String::new();
    for sense in &line.senses {
        let target = sense
            .form_of
            .iter()
            .chain(&sense.alt_of)
            .find(|t| !t.word.trim().is_empty());
        let is_form = !sense.form_of.is_empty()
            || !sense.alt_of.is_empty()
            || sense
                .tags
                .iter()
                .any(|t| SKIPPED_TAGS.contains(&t.as_str()));
        let misspelled = sense.tags.iter().any(|t| t == "misspelling");
        if let (Some(t), true, false) = (target, collect_forms, misspelled) {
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
            text.push('\n');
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
        scan_lines(FIXTURE.as_bytes(), true).unwrap()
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
        for w in ["recieve", "teh", "paris", "un", "kick the bucket", "ing"] {
            assert!(text_of(&s, w).is_empty(), "{w}");
        }
    }

    #[test]
    fn keeps_capitalised_single_word_headwords() {
        let s = fixture();
        assert_eq!(text_of(&s, "Paris"), ["A genus of plants.\n"]);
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

    #[test]
    fn form_targets_are_sorted_and_unique() {
        let s = fixture();
        let mut sorted = s.forms.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(s.forms, sorted);
        assert_eq!(s.forms.iter().filter(|(f, _)| f == "dogs").count(), 1);
    }

    #[test]
    fn misspellings_record_no_form_pair() {
        let s = fixture();
        assert!(!s.forms.iter().any(|(f, _)| f == "teh"));
    }

    #[test]
    fn a_form_of_object_without_a_word_still_marks_a_form() {
        let s = fixture();
        assert!(text_of(&s, "gizmo").is_empty());
        assert_eq!(s.malformed, 1);
    }

    #[test]
    fn keeps_caseless_scripts_and_a_last_line_without_newline() {
        let s = fixture();
        assert!(!text_of(&s, "犬").is_empty());
        assert!(!text_of(&s, "last").is_empty());
    }

    #[test]
    fn invalid_utf8_counts_as_malformed() {
        let data = b"{\"word\": \"a\", \"pos\": \"noun\", \"senses\": [{\"glosses\": [\"x\"]}]}\n\xff\xfe\n{\"word\": \"b\", \"pos\": \"noun\", \"senses\": [{\"glosses\": [\"y\"]}]}\n";
        let s = scan_lines(&data[..], false).unwrap();
        assert_eq!(s.malformed, 1);
        assert_eq!(s.entries.len(), 2);
        assert!(s.forms.is_empty());
    }
}
