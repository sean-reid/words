use super::Entry;
use anyhow::Context;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

/// A definition is an untranslated English fallback when fewer than this share of its words, ignoring
/// one-letter tokens, are headwords.
const MIN_KNOWN_SHARE: f64 = 0.5;

/// Parses lipu Linku's `words/translations/tok/definition.toml`, a flat table of `word = "definition"`.
/// An entry whose text is still the English fallback keeps its headword with an empty definition.
pub fn parse(input: &Path) -> anyhow::Result<Vec<Entry>> {
    let text =
        std::fs::read_to_string(input).with_context(|| format!("reading {}", input.display()))?;
    let entries = parse_str(&text)?;
    let empty: Vec<&str> = entries
        .iter()
        .filter(|e| e.text.is_empty())
        .map(|e| e.headwords[0].as_str())
        .collect();
    eprintln!(
        "toki pona: {} entries, {} without a toki pona definition: {}",
        entries.len(),
        empty.len(),
        empty.join(" ")
    );
    Ok(entries)
}

fn parse_str(text: &str) -> anyhow::Result<Vec<Entry>> {
    let table: BTreeMap<String, String> = toml::from_str(text).context("parsing the TOML table")?;
    let known: HashSet<&str> = table.keys().map(String::as_str).collect();
    Ok(table
        .iter()
        .map(|(word, def)| {
            let text = if is_toki_pona(def, &known) {
                def.clone()
            } else {
                String::new()
            };
            Entry::new(vec![word.clone()], text)
        })
        .collect())
}

fn is_toki_pona(def: &str, known: &HashSet<&str>) -> bool {
    let words: Vec<String> = def
        .split(|c: char| !c.is_alphabetic())
        .filter(|w| w.chars().count() > 1)
        .map(str::to_lowercase)
        .collect();
    let hits = words.iter().filter(|w| known.contains(w.as_str())).count();
    !words.is_empty() && hits as f64 / words.len() as f64 >= MIN_KNOWN_SHARE
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../../tests/fixtures/toki-pona.toml");

    fn by_word(entries: &[Entry]) -> BTreeMap<&str, &str> {
        entries
            .iter()
            .map(|e| (e.headwords[0].as_str(), e.text.as_str()))
            .collect()
    }

    #[test]
    fn keeps_translated_definitions_in_both_quote_styles() {
        let got = parse_str(SAMPLE).unwrap();
        let m = by_word(&got);
        assert!(m["ala"].starts_with("ijo li weka"));
        assert!(m["ale"].contains("nimi \"ale\""));
        assert!(m["mi"].starts_with("(nimi jan)"));
    }

    #[test]
    fn an_english_fallback_keeps_its_headword_with_no_text() {
        let got = parse_str(SAMPLE).unwrap();
        let m = by_word(&got);
        assert_eq!(got.len(), 19);
        for w in ["li", "e", "pona", "meli", "tan", "o"] {
            assert_eq!(m[w], "", "{w}");
        }
        assert!(m["kama"].starts_with("ijo li kama"));
    }

    #[test]
    fn builds_edges_from_toki_pona_text_and_none_from_fallbacks() {
        let entries = parse_str(SAMPLE).unwrap();
        let (g, _) = crate::graph::Graph::build(&entries, &[], &crate::language::TOKI_PONA);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert_eq!(g.n(), 19);
        assert!(g.out(id("ijo")).contains(&(id("ala") as u32)));
        assert!(g.out(id("li")).contains(&(id("ala") as u32)));
        assert_eq!(g.inn(id("pona")).len(), 0);
        assert_eq!(g.inn(id("tan")).len(), 0);
        let flags = crate::language::TOKI_PONA.flags(&g.words);
        assert!(flags[id("li")] && !flags[id("ijo")]);
    }

    #[test]
    fn rejects_input_that_is_not_a_table_of_strings() {
        assert!(parse_str("a = [1, 2]").is_err());
    }
}
