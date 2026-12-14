mod xml;

use super::{Entry, tarball};

use anyhow::{Context, Result, bail};
use flate2::read::GzDecoder;
use std::collections::{HashMap, HashSet};
use std::io::BufReader;
use std::path::Path;
use xml::{Event, attr};

/// Elements whose text is not definition: examples, translations, sources, pronunciation, index
/// keys, formulas, pictures, notes and the officiality mark.
const SKIPPED: &[&str] = &[
    "ekz", "trd", "trdgrp", "fnt", "ind", "pr", "frm", "bld", "mlg", "url", "rim", "adm", "ofc",
    "k", "refgrp", "sncref", "lstref", "uzo", "gra", "mrk",
];

#[derive(Default)]
struct Counts {
    articles: usize,
    derivations: usize,
    without_definition: usize,
    rejected_headwords: Vec<String>,
    unknown_entities: usize,
    x_letters: usize,
    senses: usize,
    tidied: usize,
    malformed_closes: usize,
    shadowing_variants: usize,
}

/// Parses the revo-fonto repository tarball (gzipped, as from codeload.github.com), reading only
/// `revo/*.xml` from the stream. Each `<drv>` is one entry, its headwords the comma-separated parts of
/// its `<kap>` and of the `<kap>` variants inside it; its text is its `<dif>` definitions, one per line.
/// An article whose senses sit outside any `<drv>` is one entry named by the article's own headword.
pub fn parse(input: &Path) -> Result<Vec<Entry>> {
    let file =
        std::fs::File::open(input).with_context(|| format!("reading {}", input.display()))?;
    let reader = GzDecoder::new(BufReader::with_capacity(1 << 20, file));
    let mut entries = Vec::new();
    let mut counts = Counts::default();
    tarball::each_file(reader, is_article, |path, body| {
        let xml = std::str::from_utf8(&body).with_context(|| format!("{path} is not UTF-8"))?;
        article_entries(xml, &mut entries, &mut counts);
        Ok(())
    })
    .context("reading the tarball")?;
    if entries.is_empty() {
        bail!("no revo/*.xml articles in {}", input.display());
    }
    counts.shadowing_variants = drop_shadowing_variants(&mut entries);
    report(&counts, entries.len());
    Ok(entries)
}

fn is_article(path: &str) -> bool {
    let mut parts = path.split('/');
    let (_, dir, file) = (parts.next(), parts.next(), parts.next());
    dir == Some("revo") && parts.next().is_none() && file.is_some_and(|f| f.ends_with(".xml"))
}

fn report(c: &Counts, entries: usize) {
    eprintln!(
        "revo: {} articles, {} derivations, {} entries, {} without a definition",
        c.articles, c.derivations, entries, c.without_definition
    );
    eprintln!(
        "revo: {} of {} senses tidied of dropped-child punctuation",
        c.tidied, c.senses
    );
    eprintln!(
        "revo: {} variant spellings dropped because another entry is headed by them",
        c.shadowing_variants
    );
    eprintln!(
        "revo: {} close tags without a matching open",
        c.malformed_closes
    );
    eprintln!(
        "revo: {} x-system letters converted, {} unknown entities blanked, {} headwords rejected: {}",
        c.x_letters,
        c.unknown_entities,
        c.rejected_headwords.len(),
        c.rejected_headwords
            .iter()
            .take(20)
            .cloned()
            .collect::<Vec<_>>()
            .join(" ")
    );
}

/// A `<kap>` being read: the headword text and the text of each variant.
#[derive(Default)]
struct Kap {
    main: String,
    variants: Vec<String>,
    in_variant: usize,
}

impl Kap {
    fn push(&mut self, s: &str) {
        match self.in_variant {
            0 => self.main.push_str(s),
            _ => self.variants.last_mut().unwrap().push_str(s),
        }
    }

    fn headwords(&self) -> Vec<String> {
        std::iter::once(&self.main)
            .chain(&self.variants)
            .flat_map(|t| t.split(','))
            .map(|w| w.trim().replace('/', ""))
            .filter(|w| !w.is_empty())
            .collect()
    }
}

#[derive(Default)]
struct Article {
    root: String,
    variant_roots: HashMap<String, String>,
    head: Vec<String>,
    difs: Vec<String>,
}

impl Article {
    fn root_for(&self, var: Option<&str>) -> &str {
        var.and_then(|v| self.variant_roots.get(v))
            .map_or(&self.root, |r| r)
    }
}

/// What `<tld/>` stands for at this point: the root, a variant root, or the root with its first
/// letter replaced.
fn expand_tld(art: &Article, attrs: &str) -> String {
    let root = art.root_for(attr(attrs, "var"));
    match attr(attrs, "lit") {
        Some(lit) => {
            let lit = xml::unxify(&xml::decode(lit, &mut 0), &mut 0);
            let mut rest = root.chars();
            rest.next();
            format!("{lit}{}", rest.as_str())
        }
        None => root.to_string(),
    }
}

fn article_entries(xml_text: &str, entries: &mut Vec<Entry>, counts: &mut Counts) {
    let mut art = Article::default();
    let mut stack: Vec<&str> = Vec::new();
    let mut skip = 0usize;
    let mut kap: Option<Kap> = None;
    let mut rad: Option<(String, Option<String>)> = None;
    let mut dif: Option<String> = None;
    let mut drv: Option<(Vec<String>, Vec<String>)> = None;
    for ev in xml::events(xml_text) {
        match ev {
            Event::Open { name, attrs, empty } => {
                if name == "art" {
                    art = Article::default();
                    counts.articles += 1;
                }
                if name == "tld" {
                    let text = expand_tld(&art, attrs);
                    if let Some(k) = kap.as_mut().filter(|_| skip == 0) {
                        k.push(&text);
                    } else if let Some(d) = dif.as_mut().filter(|_| skip == 0) {
                        d.push_str(&text);
                    }
                    continue;
                }
                if empty {
                    continue;
                }
                let parent = stack.last().copied();
                stack.push(name);
                if SKIPPED.contains(&name) {
                    skip += 1;
                }
                match name {
                    "drv" => {
                        counts.derivations += 1;
                        drv = Some((Vec::new(), Vec::new()));
                    }
                    "kap" if kap.is_none() && matches!(parent, Some("art" | "drv")) => {
                        kap = Some(Kap::default());
                    }
                    "var" if kap.is_some() => {
                        let k = kap.as_mut().unwrap();
                        k.variants.push(String::new());
                        k.in_variant += 1;
                    }
                    "rad" if kap.is_some() => {
                        rad = Some((String::new(), attr(attrs, "var").map(str::to_string)));
                    }
                    "dif" if dif.is_none() && skip == 0 => dif = Some(String::new()),
                    _ => {}
                }
            }
            Event::Close(name) => {
                if stack.last() == Some(&name) {
                    stack.pop();
                } else if let Some(i) = stack.iter().rposition(|n| *n == name) {
                    stack.truncate(i);
                    counts.malformed_closes += 1;
                } else {
                    counts.malformed_closes += 1;
                    continue;
                }
                skip = stack.iter().filter(|n| SKIPPED.contains(n)).count();
                match name {
                    "rad" => {
                        if let Some((text, var)) = rad.take() {
                            match var {
                                Some(v) => {
                                    art.variant_roots.insert(v, text);
                                }
                                None if art.root.is_empty() => art.root = text,
                                None => {}
                            }
                        }
                    }
                    "var" => {
                        if let Some(k) = kap.as_mut() {
                            k.in_variant = k.in_variant.saturating_sub(1);
                        }
                    }
                    "kap" if matches!(stack.last(), Some(&("art" | "drv"))) => {
                        if let Some(k) = kap.take() {
                            match drv.as_mut() {
                                Some(d) => d.0 = k.headwords(),
                                None if art.head.is_empty() => art.head = k.headwords(),
                                None => {}
                            }
                        }
                    }
                    "dif" if dif.is_some() && skip == 0 => {
                        let text = dif.take().unwrap_or_default();
                        let plain = text.split_whitespace().collect::<Vec<_>>().join(" ");
                        let line = tidy_gloss(&plain);
                        counts.senses += 1;
                        counts.tidied += usize::from(line != plain);
                        if !line.is_empty() {
                            match drv.as_mut() {
                                Some(d) => d.1.push(line),
                                None => art.difs.push(line),
                            }
                        }
                    }
                    "drv" => {
                        if let Some((heads, difs)) = drv.take() {
                            finish(heads, difs, entries, counts);
                        }
                    }
                    "art" => {
                        let heads = std::mem::take(&mut art.head);
                        let difs = std::mem::take(&mut art.difs);
                        if !difs.is_empty() {
                            finish(heads, difs, entries, counts);
                        }
                    }
                    _ => {}
                }
            }
            text_ev @ (Event::Text(_) | Event::CData(_)) => {
                if skip > 0 {
                    continue;
                }
                let text = match text_ev {
                    Event::CData(raw) => raw.to_string(),
                    Event::Text(raw) => xml::decode(raw, &mut counts.unknown_entities),
                    _ => unreachable!(),
                };
                let text = if kap.is_some() || rad.is_some() {
                    xml::unxify(&text, &mut counts.x_letters)
                } else {
                    text
                };
                if let Some((buf, _)) = rad.as_mut() {
                    buf.push_str(&text);
                }
                if let Some(k) = kap.as_mut() {
                    k.push(&text);
                } else if let Some(d) = dif.as_mut() {
                    d.push_str(&text);
                }
            }
        }
    }
}

/// Removes each variant spelling that is another entry's main headword, so a variant of one article
/// never takes over the entry of a word that has its own. Returns how many it removed.
fn drop_shadowing_variants(entries: &mut [Entry]) -> usize {
    let mains: HashSet<String> = entries.iter().map(|e| e.headwords[0].clone()).collect();
    let mut dropped = 0;
    for e in entries {
        let before = e.headwords.len();
        let main = e.headwords[0].clone();
        let mut first = true;
        e.headwords
            .retain(|h| std::mem::take(&mut first) || !mains.contains(h) || *h == main);
        dropped += before - e.headwords.len();
    }
    dropped
}

/// A definition without the punctuation its dropped children left behind: empty parentheses, a space
/// before a comma, semicolon or colon, and a trailing or leading comma, semicolon or colon.
fn tidy_gloss(text: &str) -> String {
    let mut s = text.to_string();
    loop {
        let next = s
            .replace("()", "")
            .replace("( ", "(")
            .replace(" )", ")")
            .replace(" ,", ",")
            .replace(" ;", ";")
            .replace(" :", ":");
        let next = next.split_whitespace().collect::<Vec<_>>().join(" ");
        if next == s {
            break;
        }
        s = next;
    }
    s.trim_matches([',', ';', ':', ' ']).to_string()
}

fn finish(heads: Vec<String>, difs: Vec<String>, entries: &mut Vec<Entry>, counts: &mut Counts) {
    let (good, bad): (Vec<String>, Vec<String>) = heads
        .into_iter()
        .partition(|h| h.chars().all(char::is_alphabetic));
    counts.rejected_headwords.extend(bad);
    if good.is_empty() {
        return;
    }
    if difs.is_empty() {
        counts.without_definition += 1;
    }
    entries.push(Entry::new(good, difs.join("\n")));
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/revo-mini.tar.gz"
    );

    fn entries() -> Vec<Entry> {
        parse(Path::new(FIXTURE)).unwrap()
    }

    fn find<'a>(entries: &'a [Entry], head: &str) -> &'a Entry {
        entries
            .iter()
            .find(|e| e.headwords[0] == head)
            .unwrap_or_else(|| panic!("no entry {head}"))
    }

    #[test]
    fn every_derivation_is_an_entry_named_by_its_expanded_kap() {
        let got = entries();
        let heads: Vec<&str> = got.iter().map(|e| e.headwords[0].as_str()).collect();
        for w in [
            "bona", "bone", "bono", "malbona", "vorto", "vortaro", "paroli", "parolado", "la", "ĉu",
        ] {
            assert!(heads.contains(&w), "{w} in {heads:?}");
        }
        assert!(!heads.iter().any(|h| h.contains("ujo")));
    }

    #[test]
    fn variants_follow_the_headword_and_keep_the_capital_a_tld_asks_for() {
        let got = entries();
        assert_eq!(find(&got, "bono").headwords, ["bono", "Bono"]);
        assert_eq!(find(&got, "la").headwords, ["la"]);
    }

    #[test]
    fn senses_are_one_line_each_without_examples_or_translations() {
        let got = entries();
        let bona = find(&got, "bona");
        let lines: Vec<&str> = bona.text.lines().collect();
        assert_eq!(
            lines,
            [
                "Plene taŭga por sia uzo",
                "Afabla kaj ĝentila, ĉu ne",
                "Havanta bonan koron."
            ]
        );
        assert_eq!(bona.senses.len(), 3);
        assert!(!bona.text.contains("good") && !bona.text.contains("homo"));
        let bono = find(&got, "bono");
        assert_eq!(bono.text, "Tio, kio estas bona.");
    }

    #[test]
    fn tld_expands_in_definitions_and_inside_a_word() {
        let got = entries();
        assert_eq!(find(&got, "bone").text, "En bona maniero");
        assert_eq!(find(&got, "malbona").text, "Ne bona, perĉo de vortoj.");
        assert_eq!(
            find(&got, "vortaro").text,
            "Kolekto de vortoj en lingvo, kun la signifoj de la vortoj."
        );
    }

    #[test]
    fn entities_and_x_system_become_the_real_letters() {
        let got = entries();
        assert_eq!(
            find(&got, "vorto").text,
            "Parolsono aŭ grupo da parolsonoj kun difinita senco"
        );
        assert!(find(&got, "bona").text.contains("ĉu ne"));
    }

    #[test]
    fn an_article_with_senses_outside_any_derivation_is_one_entry() {
        let got = entries();
        assert_eq!(
            find(&got, "ĉu").text,
            "Vorteto kiu demandas, ĉu io estas vera."
        );
    }

    #[test]
    fn a_derivation_with_only_a_translation_keeps_its_headword_with_no_text() {
        let got = entries();
        assert_eq!(find(&got, "laino").text, "");
        assert_eq!(find(&got, "la").text, "Artikolo por la konata aĵo.");
    }

    #[test]
    fn files_outside_revo_are_not_read() {
        assert!(entries().iter().all(|e| !e.text.contains("not an article")));
        assert!(is_article("x/revo/a.xml") && !is_article("x/bld/a.xml"));
        assert!(!is_article("x/revo/sub/a.xml") && !is_article("x/revo/a.png"));
    }

    #[test]
    fn inflected_tokens_resolve_to_headwords_and_become_edges() {
        let es = entries();
        let (g, _) = crate::graph::Graph::build(&es, &[], &crate::language::ESPERANTO);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        let has = |from: &str, to: &str| g.out(id(from)).contains(&(id(to) as u32));
        assert!(has("vorto", "malbona"), "vortoj");
        assert!(has("bona", "malbona") && has("bona", "bono") && has("bona", "bone"));
        assert!(has("bona", "bona") || g.self_loop[id("bona")], "bonan");
        assert!(has("paroli", "parolado"));
        assert!(has("vorto", "vortaro"));
        assert!(!has("bona", "vorto"));
        let flags = crate::language::ESPERANTO.flags(&g.words);
        assert!(flags[id("la")] && flags[id("ĉu")] && !flags[id("bona")]);
    }

    #[test]
    fn tidying_removes_what_dropped_children_leave_behind() {
        for (raw, want) in [
            ("Plene bona:", "Plene bona"),
            ("Tio, kio estas bona ;", "Tio, kio estas bona"),
            ("Aĵo () de vorto", "Aĵo de vorto"),
            ("Aĵo ( ) de ( vorto )", "Aĵo de (vorto)"),
            ("kaj , aŭ", "kaj, aŭ"),
            (", ; Aĵo.", "Aĵo."),
            ("Fino de frazo.", "Fino de frazo."),
        ] {
            assert_eq!(tidy_gloss(raw), want, "{raw}");
        }
    }

    fn parse_str(xml: &str) -> (Vec<Entry>, Counts) {
        let mut entries = Vec::new();
        let mut counts = Counts::default();
        article_entries(xml, &mut entries, &mut counts);
        (entries, counts)
    }

    #[test]
    fn a_close_tag_that_skips_an_open_one_restores_the_skip_depth() {
        let (got, counts) = parse_str(
            "<art><kap><rad>bon</rad></kap><drv><kap><tld/>a</kap><snc>\
             <dif>Unua <ekz>mia </dif><dif>Dua.</dif></snc></drv></art>",
        );
        assert_eq!(got[0].text, "Unua\nDua.");
        assert_eq!(counts.malformed_closes, 1);
    }

    #[test]
    fn a_stray_close_tag_is_counted_and_changes_nothing() {
        let (got, counts) = parse_str(
            "<art><kap><rad>bon</rad></kap><drv><kap><tld/>a</kap></foo><snc>\
             <dif>Tuta.</dif></snc></drv></art>",
        );
        assert_eq!(got[0].text, "Tuta.");
        assert_eq!(counts.malformed_closes, 1);
    }

    #[test]
    fn cdata_in_a_definition_is_kept_literally() {
        let (got, _) = parse_str(
            "<art><kap><rad>bon</rad></kap><drv><kap><tld/>a</kap><snc>\
             <dif>A <![CDATA[<b> &amp;]]> &amp; z.</dif></snc></drv></art>",
        );
        assert_eq!(got[0].text, "A <b> &amp; & z.");
    }

    #[test]
    fn x_system_is_converted_in_headwords_and_left_alone_in_definitions() {
        let (got, counts) = parse_str(
            "<art><kap><rad>cxu</rad></kap><drv><kap><tld/>, <tld lit=\"Cx\"/>i</kap><snc>\
             <dif>Ne Linux, nek Buxus.</dif></snc></drv></art>",
        );
        assert_eq!(got[0].headwords, ["ĉu", "Ĉui"]);
        assert_eq!(got[0].text, "Ne Linux, nek Buxus.");
        assert_eq!(counts.x_letters, 1);
    }

    #[test]
    fn a_variant_never_takes_over_the_entry_of_a_word_with_its_own() {
        let (mut got, _) = parse_str(
            "<art><kap><rad>aj</rad>, <var><kap><rad var=\"u\">a&ubreve;</rad></kap></var></kap>\
             <drv><kap><tld/>, <var><kap><tld var=\"u\"/></kap></var></kap>\
             <snc><dif>Ve.</dif></snc></drv></art>",
        );
        let (au, _) = parse_str(
            "<art><kap><rad>a&ubreve;</rad></kap><drv><kap><tld/></kap>\
             <snc><dif>Disiga konjunkcio.</dif></snc></drv></art>",
        );
        got.extend(au);
        assert_eq!(got[0].headwords, ["aj", "aŭ"]);
        assert_eq!(drop_shadowing_variants(&mut got), 1);
        assert_eq!(got[0].headwords, ["aj"]);
        assert_eq!(got[1].headwords, ["aŭ"]);
    }

    #[test]
    fn rejects_a_tarball_without_articles() {
        let err = parse(Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/shuowen-mini.tar.gz"
        )));
        assert!(err.is_err());
    }
}
