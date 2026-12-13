use super::{Entry, Sense};
use anyhow::{Context, Result, bail};
use std::collections::BTreeMap;
use std::path::Path;

const POS_FILES: [&str; 4] = ["noun", "verb", "adj", "adv"];

/// Parses a WordNet 3.1 `dict/` directory into one entry per lemma, ordered by lemma,
/// with the glosses of all its synsets joined and the quoted examples dropped.
pub fn parse(input: &Path) -> Result<Vec<Entry>> {
    let mut glosses: BTreeMap<String, Vec<(&'static str, String)>> = BTreeMap::new();
    for pos in POS_FILES.iter().copied() {
        let path = input.join(format!("data.{pos}"));
        let text = std::fs::read_to_string(&path)
            .with_context(|| format!("reading {}", path.display()))?;
        for line in text
            .lines()
            .filter(|l| !l.starts_with("  ") && !l.trim().is_empty())
        {
            let (lemmas, gloss) =
                parse_synset(line).with_context(|| format!("bad line {line:?}"))?;
            for lemma in lemmas {
                glosses.entry(lemma).or_default().push((pos, gloss.clone()));
            }
        }
    }
    Ok(glosses
        .into_iter()
        .map(|(lemma, g)| {
            let mut text = String::new();
            let mut senses = Vec::new();
            for (pos, gloss) in g {
                if !text.is_empty() {
                    text.push('\n');
                }
                senses.push(Sense {
                    pos: Some(long_pos(pos).to_string()),
                    range: text.len()..text.len() + gloss.len(),
                    ..Sense::default()
                });
                text.push_str(&gloss);
            }
            Entry {
                headwords: vec![lemma],
                text,
                senses,
                hidden: Vec::new(),
                unlinked: Vec::new(),
            }
        })
        .collect())
}

const EXCEPTION_LISTS: [&str; 4] = [
    include_str!("../../data/wordnet/noun.exc"),
    include_str!("../../data/wordnet/verb.exc"),
    include_str!("../../data/wordnet/adj.exc"),
    include_str!("../../data/wordnet/adv.exc"),
];

/// WordNet's morphological exception lists as (inflected form, base form) pairs in file order;
/// a form with several bases yields one pair per base.
pub fn exceptions() -> impl Iterator<Item = (&'static str, &'static str)> {
    EXCEPTION_LISTS
        .into_iter()
        .flat_map(str::lines)
        .flat_map(|line| {
            let mut f = line.split_whitespace();
            let form = f.next();
            f.filter_map(move |base| form.map(|form| (form, base)))
        })
}

fn parse_synset(line: &str) -> Result<(Vec<String>, String)> {
    let Some((head, gloss)) = line.split_once('|') else {
        bail!("no gloss");
    };
    let mut f = head.split_whitespace().skip(3);
    let count = usize::from_str_radix(f.next().context("no word count")?, 16)?;
    let mut lemmas: Vec<String> = Vec::new();
    for _ in 0..count {
        let w = f.next().context("missing lemma")?;
        f.next().context("missing lex id")?;
        let w = clean_lemma(w);
        if !lemmas.contains(&w) {
            lemmas.push(w);
        }
    }
    Ok((lemmas, definition(gloss)))
}

fn long_pos(pos: &str) -> &str {
    match pos {
        "adj" => "adjective",
        "adv" => "adverb",
        other => other,
    }
}

fn clean_lemma(w: &str) -> String {
    let w = ["(a)", "(p)", "(ip)"]
        .iter()
        .find_map(|m| w.strip_suffix(m))
        .unwrap_or(w);
    w.to_string()
}

fn definition(gloss: &str) -> String {
    gloss
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty() && !(s.len() > 1 && s.starts_with('"') && s.ends_with('"')))
        .collect::<Vec<_>>()
        .join("; ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/wordnet")
    }

    fn entry(h: &str, t: &str) -> (Vec<String>, String) {
        (vec![h.to_string()], t.to_string())
    }

    #[test]
    fn parses_fixture_entries() {
        let got: Vec<_> = parse(&fixture())
            .unwrap()
            .into_iter()
            .map(|e| (e.headwords, e.text))
            .collect();
        let want = vec![
            entry("Run", "move fast on foot"),
            entry("alpha", "a greek letter"),
            entry("animal", "a living organism that feeds on organic matter"),
            entry("bark", "make a sharp loud sound"),
            entry("beta", "a greek letter"),
            entry("delta", "a greek letter"),
            entry("dog", "a domesticated canine"),
            entry("domestic_dog", "a domesticated canine"),
            entry("epsilon", "a greek letter"),
            entry("eta", "a greek letter"),
            entry("galore", "remote; and sparse"),
            entry("gamma", "a greek letter"),
            entry("inch", "a unit of length (used with \"of\"); a 5\" board"),
            entry("iota", "a greek letter"),
            entry("kappa", "a greek letter"),
            entry("outback", "remote; and sparse"),
            entry("quickly", "with speed"),
            entry("ready", "easy to reach"),
            entry("ready_to_hand", "easy to reach"),
            entry("run", "move fast on foot"),
            entry("sprint", "run very fast"),
            entry("theta", "a greek letter"),
            entry("zeta", "a greek letter"),
        ];
        assert_eq!(got, want);
    }

    #[test]
    fn reads_the_vendored_exception_lists() {
        let got: Vec<_> = exceptions().collect();
        assert!(got.len() > 5000);
        assert!(got.contains(&("mice", "mouse")));
        assert!(got.contains(&("ran", "run")));
        assert!(got.contains(&("better", "good")));
        assert!(got.contains(&("better", "well")));
        assert!(got.iter().all(|(f, b)| !f.is_empty() && !b.is_empty()));
    }

    #[test]
    fn keeps_inline_quotes_and_drops_only_example_segments() {
        assert_eq!(
            definition(r#" a unit (used with "of"); a 5" board; "an example"; "#),
            r#"a unit (used with "of"); a 5" board"#
        );
        assert_eq!(clean_lemma("odd(x)"), "odd(x)");
        assert_eq!(clean_lemma("Outback(a)"), "Outback");
    }

    #[test]
    fn missing_directory_errors() {
        assert!(parse(&fixture().join("nope")).is_err());
    }
}
