use super::Entry;
use anyhow::{Context, Result, bail};
use std::collections::BTreeMap;
use std::path::Path;

const POS_FILES: [&str; 4] = ["noun", "verb", "adj", "adv"];

/// Parses a WordNet 3.1 `dict/` directory into one entry per lemma, ordered by lemma,
/// with the glosses of all its synsets joined and the quoted examples dropped.
pub fn parse(input: &Path) -> Result<Vec<Entry>> {
    let mut glosses: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for pos in POS_FILES {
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
                glosses.entry(lemma).or_default().push(gloss.clone());
            }
        }
    }
    Ok(glosses
        .into_iter()
        .map(|(lemma, g)| Entry {
            headwords: vec![lemma],
            text: g.join("\n"),
        })
        .collect())
}

/// Reads `noun.exc`, `verb.exc`, `adj.exc` and `adv.exc` as (inflected form, base form) pairs in file order.
#[allow(dead_code)]
pub fn exceptions(input: &Path) -> Result<Vec<(String, String)>> {
    let mut pairs = Vec::new();
    for pos in POS_FILES {
        let path = input.join(format!("{pos}.exc"));
        let text = std::fs::read_to_string(&path)
            .with_context(|| format!("reading {}", path.display()))?;
        for line in text.lines() {
            let mut f = line.split_whitespace();
            let Some(form) = f.next() else { continue };
            pairs.extend(f.map(|base| (form.to_string(), base.to_string())));
        }
    }
    Ok(pairs)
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
    fn reads_exception_pairs() {
        let got = exceptions(&fixture()).unwrap();
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(
            got,
            vec![
                pair("dogs", "dog"),
                pair("mice", "mouse"),
                pair("ran", "run"),
                pair("barking", "bark"),
                pair("bites", "bite"),
                pair("bites", "bit"),
                pair("better", "good"),
                pair("better", "well"),
            ]
        );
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
