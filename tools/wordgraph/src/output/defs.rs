use super::format::{header, varint};
use crate::definitions::Definitions;

/// Nodes per shard: as many as keep the average shard near `TARGET` bytes before compression, in
/// multiples of 64 once there are that many, and at least one.
pub fn shard_size(defs: &Definitions) -> usize {
    let raw: usize = defs
        .iter()
        .flatten()
        .map(|s| s.text.len() + 4 + 6 * s.links.len())
        .sum();
    let per_node = (raw / defs.len().max(1)).max(1);
    let fit = (TARGET / per_node).max(1);
    if fit >= 64 { fit - fit % 64 } else { fit }
}

const TARGET: usize = 96 * 1024;

/// One file per `size` nodes, `defs/000.bin` onwards, each holding the senses of its nodes.
pub fn shards(defs: &Definitions, size: usize) -> Vec<(String, Vec<u8>)> {
    defs.chunks(size)
        .enumerate()
        .map(|(i, nodes)| {
            (
                format!("defs/{i:03}.bin"),
                shard(defs.len(), i * size, nodes),
            )
        })
        .collect()
}

fn shard(n: usize, first: usize, nodes: &[Vec<crate::definitions::DefSense>]) -> Vec<u8> {
    let mut table: Vec<&str> = Vec::new();
    for pos in nodes.iter().flatten().filter_map(|s| s.pos.as_deref()) {
        if !table.contains(&pos) {
            table.push(pos);
        }
    }
    let mut out = header(b"WGD1", n);
    out.extend_from_slice(&(first as u32).to_le_bytes());
    out.extend_from_slice(&(nodes.len() as u32).to_le_bytes());
    varint(&mut out, table.len() as u32);
    for pos in &table {
        varint(&mut out, pos.len() as u32);
        out.extend_from_slice(pos.as_bytes());
    }
    for senses in nodes {
        varint(&mut out, senses.len() as u32);
        for s in senses {
            let pos = s
                .pos
                .as_deref()
                .map_or(0, |p| 1 + table.iter().position(|t| *t == p).unwrap());
            varint(&mut out, pos as u32);
            varint(&mut out, s.text.len() as u32);
            out.extend_from_slice(s.text.as_bytes());
            varint(&mut out, s.links.len() as u32);
            let mut at = 0;
            for l in &s.links {
                varint(
                    &mut out,
                    l.start
                        .checked_sub(at)
                        .expect("links are ordered and disjoint"),
                );
                varint(&mut out, l.len);
                varint(&mut out, l.node);
                at = l.start + l.len;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::definitions::{DefSense, Link};
    use crate::graph::Graph;
    use crate::language::{
        CHINESE, CZECH, DUTCH, ENGLISH, ESPERANTO, FRENCH, GERMAN, GREEK, ITALIAN, JAPANESE,
        Language, POLISH, PORTUGUESE, RUSSIAN, SHUOWEN, SIMPLE_ENGLISH, SPANISH, TOKI_PONA,
        VIETNAMESE,
    };
    use crate::source::{Entry, Forms};
    use std::collections::BTreeSet;
    use std::path::{Path, PathBuf};

    fn fixture(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(name)
    }

    fn varint_at(b: &[u8], at: &mut usize) -> usize {
        let (mut x, mut shift) = (0, 0);
        loop {
            let byte = b[*at];
            *at += 1;
            x |= usize::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return x;
            }
            shift += 7;
        }
    }

    /// Reads a shard back into (first node, senses per node).
    fn decode(b: &[u8], n: usize) -> (usize, Vec<Vec<DefSense>>) {
        assert_eq!(&b[..4], b"WGD1");
        let word = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!(word(4), n);
        let (first, count) = (word(8), word(12));
        let mut at = 16;
        let text = |at: &mut usize| {
            let len = varint_at(b, at);
            let s = String::from_utf8(b[*at..*at + len].to_vec()).unwrap();
            *at += len;
            s
        };
        let table: Vec<String> = (0..varint_at(b, &mut at)).map(|_| text(&mut at)).collect();
        let nodes = (0..count)
            .map(|_| {
                (0..varint_at(b, &mut at))
                    .map(|_| {
                        let pos = varint_at(b, &mut at);
                        let shown = text(&mut at);
                        let mut end = 0;
                        let links = (0..varint_at(b, &mut at))
                            .map(|_| {
                                let start = end + varint_at(b, &mut at);
                                let len = varint_at(b, &mut at);
                                end = start + len;
                                let node = varint_at(b, &mut at) as u32;
                                Link {
                                    start: start as u32,
                                    len: len as u32,
                                    node,
                                }
                            })
                            .collect();
                        DefSense {
                            pos: pos.checked_sub(1).map(|i| table[i].clone()),
                            text: shown,
                            links,
                        }
                    })
                    .collect()
            })
            .collect();
        assert_eq!(at, b.len());
        (first, nodes)
    }

    fn one(text: &str, links: &[(u32, u32, u32)], pos: Option<&str>) -> DefSense {
        DefSense {
            pos: pos.map(String::from),
            text: text.into(),
            links: links
                .iter()
                .map(|&(start, len, node)| Link { start, len, node })
                .collect(),
        }
    }

    #[test]
    fn shards_split_by_fixed_id_ranges_and_round_trip() {
        let defs: Definitions = (0..7)
            .map(|i| match i % 3 {
                0 => vec![],
                1 => vec![one("héllo wörld", &[(0, 6, 5), (7, 6, 2)], Some("noun"))],
                _ => vec![
                    one("a", &[], None),
                    one("b word", &[(2, 4, 0)], Some("verb")),
                ],
            })
            .collect();
        let files = shards(&defs, 3);
        let names: Vec<&str> = files.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["defs/000.bin", "defs/001.bin", "defs/002.bin"]);
        let mut back = Vec::new();
        for (i, (_, bytes)) in files.iter().enumerate() {
            let (first, nodes) = decode(bytes, 7);
            assert_eq!(first, 3 * i);
            back.extend(nodes);
        }
        assert_eq!(back, defs);
    }

    #[test]
    #[should_panic(expected = "links are ordered and disjoint")]
    fn overlapping_links_fail_loudly_instead_of_wrapping() {
        let defs: Definitions = vec![vec![one("abcdef", &[(0, 4, 0), (2, 2, 0)], None)]];
        shards(&defs, 1);
    }

    #[test]
    fn shard_size_follows_the_average_node() {
        let node = |bytes: usize| vec![one(&"x".repeat(bytes), &[], None)];
        let small: Definitions = (0..5000).map(|_| node(100)).collect();
        let big: Definitions = (0..5000).map(|_| node(2000)).collect();
        assert_eq!(shard_size(&small) % 64, 0);
        assert!(shard_size(&small) > shard_size(&big) * 15);
        assert_eq!(shard_size(&Vec::new()), TARGET - TARGET % 64);
        let huge: Definitions = vec![node(TARGET * 3)];
        assert_eq!(shard_size(&huge), 1);
    }

    /// Webster's displayed text leaves out the lowercase letters that open sub-senses, so a word that
    /// is one such letter may be missing from the links. Capitals, digits and longer words never are.
    fn is_marker_letter(w: &str) -> bool {
        w.len() == 1 && w.bytes().all(|b| b.is_ascii_lowercase())
    }

    /// Every linked node of a word is one of its in-neighbours that is not a function word, and every
    /// such in-neighbour is linked at least once. With `letters_hidden`, the marker letters are not required.
    fn assert_links_are_the_edges(
        entries: &[Entry],
        forms: &Forms,
        lang: &Language,
        letters_hidden: bool,
    ) -> usize {
        let (g, _, defs) = Graph::build_with_definitions(entries, forms, lang);
        let (g, defs) = g.sorted_with(defs);
        let stop = lang.flags(&g.words);
        let mut linked = 0;
        for v in 0..g.n() {
            let got: BTreeSet<u32> = defs[v]
                .iter()
                .flat_map(|s| &s.links)
                .map(|l| l.node)
                .filter(|&u| !(letters_hidden && is_marker_letter(&g.words[u as usize])))
                .collect();
            let want: BTreeSet<u32> = g
                .inn(v)
                .iter()
                .copied()
                .filter(|&u| {
                    let w = &g.words[u as usize];
                    !stop[u as usize] && !(letters_hidden && is_marker_letter(w))
                })
                .collect();
            assert_eq!(got, want, "{}", g.words[v]);
            for s in &defs[v] {
                let mut prev_end = 0;
                for l in &s.links {
                    assert!(l.start >= prev_end, "{}", g.words[v]);
                    prev_end = l.start + l.len;
                    let from = l.start as usize;
                    assert!(s.text.is_char_boundary(from));
                    assert!(s.text.is_char_boundary(from + l.len as usize));
                    assert!(from + l.len as usize <= s.text.len());
                    assert_ne!(l.node as usize, v);
                    linked += 1;
                }
            }
        }
        linked
    }

    fn wiktionary(name: &str, lang: &Language, native: bool) -> (Vec<Entry>, Forms) {
        crate::source::wiktionary::parse(&fixture(name), lang, native).unwrap()
    }

    #[test]
    fn links_match_the_graph_edges_in_every_fixture() {
        let none = Vec::new();
        let webster = crate::source::webster::parse(&fixture("webster-mini.txt")).unwrap();
        assert!(assert_links_are_the_edges(&webster, &none, &ENGLISH, true) > 0);
        let johnson = crate::source::johnson::parse(&fixture("johnson-mini.txt")).unwrap();
        assert!(assert_links_are_the_edges(&johnson, &none, &ENGLISH, false) > 0);
        let wordnet = crate::source::wordnet::parse(&fixture("wordnet")).unwrap();
        assert!(assert_links_are_the_edges(&wordnet, &none, &ENGLISH, false) > 0);
        let (e, f) = wiktionary("wiktionary.jsonl", &ENGLISH, false);
        assert!(assert_links_are_the_edges(&e, &f, &ENGLISH, false) > 0);
        for (name, lang) in [
            ("wiktionary-fr.jsonl", FRENCH),
            ("wiktionary-de.jsonl", GERMAN),
            ("wiktionary-ru.jsonl", RUSSIAN),
            ("wiktionary-simple.jsonl", SIMPLE_ENGLISH),
            ("wiktionary-pt.jsonl", PORTUGUESE),
            ("wiktionary-es.jsonl", SPANISH),
            ("wiktionary-it.jsonl", ITALIAN),
        ] {
            let (e, f) = wiktionary(name, &lang, true);
            assert_links_are_the_edges(&e, &f, &lang, false);
        }
        for (name, lang) in [
            ("wiktionary-nl.jsonl", DUTCH),
            ("wiktionary-pl.jsonl", POLISH),
            ("wiktionary-cs.jsonl", CZECH),
            ("wiktionary-el.jsonl", GREEK),
            ("wiktionary-ja.jsonl", JAPANESE),
            ("wiktionary-zh.jsonl", CHINESE),
            ("wiktionary-vi.jsonl", VIETNAMESE),
        ] {
            let (e, f) = wiktionary(name, &lang, true);
            assert!(
                assert_links_are_the_edges(&e, &f, &lang, false) > 0,
                "{name}"
            );
        }
        let toki = crate::source::toki_pona::parse(&fixture("toki-pona.toml")).unwrap();
        assert!(assert_links_are_the_edges(&toki, &none, &TOKI_PONA, false) > 0);
        let shuowen = crate::source::shuowen::parse(&fixture("shuowen-mini.tar.gz")).unwrap();
        assert!(assert_links_are_the_edges(&shuowen.entries, &none, &SHUOWEN, false) > 0);
        let revo = crate::source::revo::parse(&fixture("revo-mini.tar.gz")).unwrap();
        assert!(assert_links_are_the_edges(&revo, &none, &ESPERANTO, false) > 0);
    }

    #[test]
    fn an_inflected_esperanto_token_links_to_its_headword() {
        let revo = crate::source::revo::parse(&fixture("revo-mini.tar.gz")).unwrap();
        let (g, _, defs) = Graph::build_with_definitions(&revo, &[], &ESPERANTO);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        let sense = &defs[id("malbona")][0];
        let linked: Vec<(&str, usize)> = sense
            .links
            .iter()
            .map(|l| {
                let at = l.start as usize;
                (&sense.text[at..at + l.len as usize], l.node as usize)
            })
            .collect();
        assert_eq!(linked, [("bona", id("bona")), ("vortoj", id("vorto"))]);
    }

    /// The text each link of the word `w` covers, with its node.
    fn linked_text(name: &str, lang: &Language, w: &str) -> Vec<(String, String)> {
        let (e, f) = wiktionary(name, lang, true);
        let (g, _, defs) = Graph::build_with_definitions(&e, &f, lang);
        let v = g.words.iter().position(|x| x == w).unwrap();
        defs[v]
            .iter()
            .flat_map(|s| {
                s.links.iter().map(|l| {
                    let at = l.start as usize;
                    let text = s.text[at..at + l.len as usize].to_string();
                    (text, g.words[l.node as usize].clone())
                })
            })
            .collect()
    }

    #[test]
    fn a_link_covers_the_whole_multi_character_or_multi_syllable_word() {
        let zh = linked_text("wiktionary-zh.jsonl", &CHINESE, "電子計算機");
        assert!(zh.contains(&("電腦".into(), "電腦".into())), "{zh:?}");
        let ja = linked_text("wiktionary-ja.jsonl", &JAPANESE, "青");
        assert!(ja.contains(&("草木".into(), "草木".into())), "{ja:?}");
        let vi = linked_text("wiktionary-vi.jsonl", &VIETNAMESE, "nước");
        assert!(
            vi.contains(&("Chất lỏng".into(), "chất lỏng".into())),
            "{vi:?}"
        );
    }

    #[test]
    fn a_function_word_inside_a_segmented_text_is_not_linked() {
        let ja = linked_text("wiktionary-ja.jsonl", &JAPANESE, "青");
        assert!(ja.iter().all(|(_, node)| node != "の"), "{ja:?}");
        let vi = linked_text("wiktionary-vi.jsonl", &VIETNAMESE, "xin chào");
        assert!(vi.iter().all(|(_, node)| node != "khi"), "{vi:?}");
    }

    #[test]
    #[ignore = "reads the Webster text named by WORDGRAPH_WEBSTER"]
    fn links_match_the_graph_edges_in_the_real_webster_text() {
        let path = std::env::var("WORDGRAPH_WEBSTER").unwrap();
        let entries = crate::source::webster::parse(Path::new(&path)).unwrap();
        assert!(assert_links_are_the_edges(&entries, &Vec::new(), &ENGLISH, true) > 100_000);
    }

    #[test]
    fn a_shared_headword_keeps_each_entry_and_part_of_speech_as_its_own_sense() {
        let (e, f) = wiktionary("wiktionary.jsonl", &ENGLISH, false);
        let (g, _, defs) = Graph::build_with_definitions(&e, &f, &ENGLISH);
        let bark = g.words.iter().position(|w| w == "bark").unwrap();
        let shown: Vec<(Option<&str>, &str)> = defs[bark]
            .iter()
            .map(|s| (s.pos.as_deref(), s.text.as_str()))
            .collect();
        assert!(shown.len() >= 3, "{shown:?}");
        assert!(
            shown
                .iter()
                .any(|(p, t)| *p == Some("noun") && t.contains("dog"))
        );
        assert!(
            shown
                .iter()
                .any(|(p, t)| *p == Some("verb") && t.contains("To make"))
        );
        assert!(shown.iter().all(|(_, t)| !t.contains('\n')));
    }

    #[test]
    fn webster_senses_drop_their_list_numbers() {
        let entries = crate::source::webster::parse(&fixture("webster-mini.txt")).unwrap();
        let (g, _, defs) = Graph::build_with_definitions(&entries, &[], &ENGLISH);
        let numbered = defs
            .iter()
            .flatten()
            .filter(|s| {
                s.text
                    .split_once(". ")
                    .is_some_and(|(n, _)| n.parse::<u32>().is_ok())
            })
            .count();
        assert_eq!(numbered, 0);
        assert_eq!(defs.len(), g.n());
    }
}
