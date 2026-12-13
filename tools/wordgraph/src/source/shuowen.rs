mod clause;
mod tarball;

use super::Entry;
use anyhow::{Context, Result, bail};
use clause::{Reference, Text};
use flate2::read::GzDecoder;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::io::BufReader;
use std::path::Path;

pub struct Shuowen {
    pub entries: Vec<Entry>,
    /// For each entry, the characters its formulae name, kept out of the definition text.
    pub structure: Vec<Vec<Reference>>,
    /// For each entry, the formulae kept as phrases.
    pub texts: Vec<Vec<Text>>,
}

#[derive(Deserialize)]
struct Character {
    id: u32,
    wordhead: String,
    explanation: String,
    #[serde(default)]
    variants: Vec<Variant>,
}

#[derive(Deserialize)]
struct Variant {
    #[serde(default)]
    wordhead: String,
}

/// Parses the shuowen repository tarball (gzipped, as from codeload.github.com) into one entry per
/// character in `data/`, ordered by id. The entry text is the gloss part of the explanation, and each
/// 重文 variant becomes an alternative spelling after the canonical headword. A variant that is
/// itself a headword, or already claimed by an earlier character, is not listed.
pub fn parse(input: &Path) -> Result<Shuowen> {
    let file =
        std::fs::File::open(input).with_context(|| format!("reading {}", input.display()))?;
    let reader = GzDecoder::new(BufReader::with_capacity(1 << 20, file));
    let mut chars: Vec<Character> = Vec::new();
    let mut malformed = 0;
    tarball::each_file(reader, is_data_file, |path, body| {
        match serde_json::from_slice(&body) {
            Ok(c) => chars.push(c),
            Err(e) => {
                eprintln!("shuowen: skipping {path}: {e}");
                malformed += 1;
            }
        }
        Ok(())
    })
    .context("reading the tarball")?;
    if chars.is_empty() {
        bail!("no data/*.json files in {}", input.display());
    }
    let out = build(chars);
    report(&out, malformed);
    Ok(out)
}

fn is_data_file(path: &str) -> bool {
    let mut parts = path.split('/');
    let (_, dir, file) = (parts.next(), parts.next(), parts.next());
    dir == Some("data") && parts.next().is_none() && file.is_some_and(|f| f.ends_with(".json"))
}

fn build(mut chars: Vec<Character>) -> Shuowen {
    chars.sort_by_key(|c| c.id);
    let heads: HashSet<String> = chars.iter().map(|c| c.wordhead.clone()).collect();
    let mut claimed: HashSet<String> = HashSet::new();
    let mut out = Shuowen {
        entries: Vec::new(),
        structure: Vec::new(),
        texts: Vec::new(),
    };
    for c in chars {
        let split = clause::split(&c.explanation);
        let mut headwords = vec![c.wordhead.clone()];
        for v in c.variants {
            let w = v.wordhead;
            if !w.is_empty() && !heads.contains(&w) && claimed.insert(w.clone()) {
                headwords.push(w);
            }
        }
        out.structure.push(split.refs);
        out.texts.push(split.texts);
        out.entries.push(Entry {
            headwords,
            text: split.gloss,
        });
    }
    out
}

/// Node count and the distinct edges a gloss-only graph has against one that also followed the characters named in formulae; phrases kept as text add none.
struct Counts {
    heads: usize,
    variants: usize,
    gloss_edges: usize,
    all_edges: usize,
}

fn counts(out: &Shuowen) -> Counts {
    let mut node: HashMap<&str, usize> = HashMap::new();
    for e in &out.entries {
        let id = node.len();
        node.entry(e.headwords[0].as_str()).or_insert(id);
    }
    let heads = node.len();
    let mut variants = 0;
    for e in &out.entries {
        let id = node[e.headwords[0].as_str()];
        for v in &e.headwords[1..] {
            variants += 1;
            node.entry(v.as_str()).or_insert(id);
        }
    }
    let mut buf = [0u8; 4];
    let mut resolve = |ch: char| node.get(&*ch.encode_utf8(&mut buf)).copied();
    let mut gloss: HashSet<(usize, usize)> = HashSet::new();
    let mut all: HashSet<(usize, usize)> = HashSet::new();
    for (e, s) in out.entries.iter().zip(&out.structure) {
        let v = node[e.headwords[0].as_str()];
        for ch in e.text.chars().filter(|c| c.is_alphabetic()) {
            if let Some(u) = resolve(ch) {
                gloss.insert((u, v));
            }
        }
        for r in s {
            if let Some(u) = resolve(r.ch) {
                all.insert((u, v));
            }
        }
    }
    all.extend(gloss.iter().copied());
    Counts {
        heads,
        variants,
        gloss_edges: gloss.len(),
        all_edges: all.len(),
    }
}

fn report(out: &Shuowen, malformed: usize) {
    let c = counts(out);
    eprintln!(
        "shuowen: {} entries, {} headwords, {} variants, {malformed} malformed files skipped",
        out.entries.len(),
        c.heads,
        c.variants,
    );
    eprintln!(
        "shuowen: {} edges from glosses, {} with the characters the formulae name (phrases are not counted)",
        c.gloss_edges, c.all_edges
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use clause::Role;

    fn fixture() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/shuowen-mini.tar.gz")
    }

    fn find<'a>(s: &'a Shuowen, head: &str) -> (&'a Entry, &'a Vec<Reference>) {
        let i = s
            .entries
            .iter()
            .position(|e| e.headwords[0] == head)
            .unwrap();
        (&s.entries[i], &s.structure[i])
    }

    fn refs(r: &[Reference], role: Role) -> String {
        r.iter().filter(|r| r.role == role).map(|r| r.ch).collect()
    }

    #[test]
    fn reads_the_tarball_ordered_by_id() {
        let s = parse(&fixture()).unwrap();
        assert_eq!(s.entries.len(), 25);
        assert_eq!(s.entries.len(), s.structure.len());
        assert_eq!(s.entries[0].headwords, ["一", "弌"]);
        assert_eq!(s.entries[0].text, "惟初太始，道立於一，造分天地，化成萬物");
        assert_eq!(s.entries[1].headwords[0], "元");
    }

    #[test]
    fn keeps_the_gloss_and_names_the_formulae() {
        let s = parse(&fixture()).unwrap();
        let (e, r) = find(&s, "䞪");
        assert_eq!(e.text, "行皃");
        assert_eq!(refs(r, Role::Component), "走");
        assert_eq!(refs(r, Role::Phonetic), "匠");
        assert_eq!(refs(r, Role::Reading), "匠");
        let (e, r) = find(&s, "祏");
        assert_eq!(e.text, "宗廟主也。《周禮》有郊、宗、石室。一曰大夫以石爲主");
        assert_eq!(refs(r, Role::Component), "示石");
        assert_eq!(refs(r, Role::Phonetic), "石");
    }

    #[test]
    fn variants_are_alternative_spellings() {
        let s = parse(&fixture()).unwrap();
        assert_eq!(find(&s, "帝").0.headwords, ["帝", "𢂇"]);
        assert_eq!(find(&s, "元").0.headwords, ["元"]);
    }

    #[test]
    fn a_variant_that_is_a_headword_stays_a_headword() {
        let c = |id, head: &str, vars: &[&str]| Character {
            id,
            wordhead: head.into(),
            explanation: String::new(),
            variants: vars
                .iter()
                .map(|v| Variant {
                    wordhead: (*v).into(),
                })
                .collect(),
        };
        let s = build(vec![
            c(2, "乙", &["甲", "丙", ""]),
            c(1, "甲", &["丙"]),
            c(3, "丁", &["丙"]),
        ]);
        let heads: Vec<_> = s.entries.iter().map(|e| e.headwords.clone()).collect();
        assert_eq!(heads, [vec!["甲", "丙"], vec!["乙"], vec!["丁"]]);
    }

    #[test]
    fn counts_glosses_apart_from_formulae() {
        let c = counts(&parse(&fixture()).unwrap());
        assert!(c.gloss_edges > 0 && c.gloss_edges < c.all_edges);
        assert_eq!(c.heads, 24);
    }

    #[test]
    fn builds_a_graph_of_characters_from_glosses_only() {
        let s = parse(&fixture()).unwrap();
        let (g, _) = crate::graph::Graph::build(&s.entries, &[], &crate::language::SHUOWEN);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert_eq!(g.n(), 24);
        assert!(!g.words.contains(&"弌".to_string()));
        assert!(g.out(id("禮")).contains(&(id("祏") as u32)));
        for defined in ["元", "吏"] {
            assert!(
                !g.out(id("一")).contains(&(id(defined) as u32)),
                "{defined}"
            );
        }
        assert!(g.self_loop[id("一")]);
    }

    #[test]
    fn missing_file_errors_and_data_files_are_matched_by_path() {
        assert!(parse(&fixture().with_extension("nope")).is_err());
        assert!(!is_data_file("shuowen-master/README.md"));
        assert!(!is_data_file("shuowen-master/doc/x.json"));
        assert!(is_data_file("shuowen-master/data/7.json"));
    }

    #[test]
    fn an_archive_without_data_files_errors() {
        use flate2::{Compression, write::GzEncoder};
        use std::io::Write;
        let path =
            std::env::temp_dir().join(format!("wordgraph-shuowen-{}.tgz", std::process::id()));
        let mut gz = GzEncoder::new(std::fs::File::create(&path).unwrap(), Compression::fast());
        gz.write_all(&[0u8; 1024]).unwrap();
        gz.finish().unwrap();
        let err = parse(&path).err().unwrap().to_string();
        std::fs::remove_file(&path).unwrap();
        assert!(err.contains("no data/*.json"), "{err}");
    }
}
