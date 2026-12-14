use super::{Entry, Forms, Sense as Part};
use crate::language::Language;
use anyhow::Context;
use serde::Deserialize;
use std::collections::HashSet;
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
    #[serde(default)]
    word: String,
    #[serde(default)]
    lang_code: String,
    #[serde(default)]
    pos: String,
    #[serde(default)]
    senses: Vec<Sense>,
    #[serde(default)]
    forms: Vec<FormEntry>,
}

#[derive(Deserialize)]
struct FormEntry {
    #[serde(default)]
    form: String,
    #[serde(default)]
    tags: Vec<String>,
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
    #[serde(default)]
    categories: Vec<Category>,
}

/// Categories are plain names in most editions; any other shape never matches.
#[derive(Deserialize)]
#[serde(untagged)]
enum Category {
    Name(String),
    Other(serde::de::IgnoredAny),
}

#[derive(Deserialize)]
struct Target {
    #[serde(default)]
    word: String,
}

struct GlossForm {
    word: String,
    base: String,
    pos: Option<String>,
    glosses: Vec<String>,
}

/// Everything one pass over the file yields.
struct Scan {
    entries: Vec<Entry>,
    /// Glossless single-character entries and the characters the glosses use; a bare entry is kept
    /// only when some gloss uses its character.
    bare: Vec<Entry>,
    used: HashSet<char>,
    /// Headwords whose gloss is a stub for another headword; they are never bare nodes.
    stubbed: HashSet<String>,
    /// (inflected or alternative form, base word), sorted and deduplicated.
    forms: Forms,
    /// Category-marked form senses read from their gloss; a pair when the base is a headword, else a definition.
    gloss_forms: Vec<GlossForm>,
    malformed: usize,
}

/// Parses the kaikki.org JSONL extraction of a Wiktionary edition in one streaming pass, keeping the
/// entries of `lang` (the edition's own language, matched on `lang_code`; a line without one is kept).
/// Returns the entries and the (form, base) pairs from form-of and alt-of senses, sorted and unique;
/// with `entry_forms`, also the single-word entries of each lemma's `forms` list.
/// With `lang.capital_names`, entries whose headword is capitalised are dropped as proper names.
/// An edition with no form-of data marks inflected forms by sense category (`lang.form_categories`);
/// the base word is the one after the first " of " in the gloss.
/// Unparseable lines are skipped and counted on stderr.
pub fn parse(
    input: &Path,
    lang: &Language,
    entry_forms: bool,
) -> anyhow::Result<(Vec<Entry>, Forms)> {
    let file =
        std::fs::File::open(input).with_context(|| format!("reading {}", input.display()))?;
    let scan = scan_lines(BufReader::with_capacity(1 << 20, file), lang, entry_forms)?;
    eprintln!(
        "wiktionary: {} entries, {} form pairs, {} malformed lines skipped",
        scan.entries.len(),
        scan.forms.len(),
        scan.malformed
    );
    Ok((scan.entries, scan.forms))
}

fn scan_lines(
    mut reader: impl BufRead,
    lang: &Language,
    entry_forms: bool,
) -> anyhow::Result<Scan> {
    let mut scan = Scan {
        entries: Vec::new(),
        bare: Vec::new(),
        used: HashSet::new(),
        stubbed: HashSet::new(),
        forms: Vec::new(),
        gloss_forms: Vec::new(),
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
            Ok(line) => absorb(&mut scan, line, lang, entry_forms),
            Err(_) => scan.malformed += 1,
        }
    }
    let headwords: HashSet<&str> = scan
        .entries
        .iter()
        .map(|e| e.headwords[0].as_str())
        .collect();
    let mut known = Vec::new();
    let mut kept = Vec::new();
    for g in scan.gloss_forms.drain(..) {
        if headwords.contains(g.base.as_str()) {
            known.push((g.word, g.base));
        } else {
            kept.push(g);
        }
    }
    scan.forms.extend(known);
    for g in kept.into_iter().filter(|g| !g.glosses.is_empty()) {
        let mut text = String::new();
        let mut senses = Vec::new();
        for gloss in &g.glosses {
            senses.push(Part {
                pos: g.pos.clone(),
                range: text.len()..text.len() + gloss.len(),
                ..Part::default()
            });
            text.push_str(gloss);
            text.push('\n');
        }
        scan.entries.push(Entry {
            headwords: vec![g.word],
            text,
            senses,
            hidden: Vec::new(),
            unlinked: Vec::new(),
        });
    }
    let used = std::mem::take(&mut scan.used);
    scan.entries.extend(scan.bare.drain(..).filter(|e| {
        !scan.stubbed.contains(&e.headwords[0]) && e.headwords[0].chars().any(|c| used.contains(&c))
    }));
    scan.forms.sort_unstable();
    scan.forms.dedup();
    Ok(scan)
}

/// Letters only, or with `spaced`, letters in words joined by single spaces.
fn is_plain_word(w: &str, spaced: bool) -> bool {
    let letters = |p: &str| !p.is_empty() && p.chars().all(char::is_alphabetic);
    if spaced {
        w.split(' ').all(letters)
    } else {
        letters(w)
    }
}

const FORM_WORDS: &[&str] = &[
    "plural",
    "past",
    "tense",
    "participle",
    "form",
    "comparative",
    "superlative",
    "person",
];

const MAX_FORM_PREFIX_WORDS: usize = 6;

const GLOSS_FILLER: &[&str] = &["to", "the", "a", "an", "verb", "noun", "word", "adjective"];

/// The word after the first " of " in a gloss such as "The plural form of canvas; more than one canvas"
/// whose clause names a form in a few words, passing over filler ("past tense of to be", "participle of the verb run") when a word follows it.
fn base_after_of(gloss: &str) -> Option<&str> {
    let at = gloss.match_indices(" of ").map(|(i, _)| i).find(|&i| {
        let clause = gloss[..i].rsplit([';', ',', ':']).next().unwrap_or("");
        let words: Vec<String> = clause
            .split(|c: char| !c.is_alphabetic())
            .filter(|w| !w.is_empty())
            .map(str::to_lowercase)
            .collect();
        words.len() <= MAX_FORM_PREFIX_WORDS
            && words.iter().any(|w| FORM_WORDS.contains(&w.as_str()))
    })?;
    let mut rest = &gloss[at + " of ".len()..];
    loop {
        let end = rest
            .find(|c: char| !c.is_alphabetic())
            .unwrap_or(rest.len());
        let (word, tail) = rest.split_at(end);
        let next = tail.trim_start();
        let continues = tail.starts_with(char::is_whitespace)
            && next.chars().next().is_some_and(char::is_alphabetic);
        if GLOSS_FILLER.contains(&word) && continues {
            rest = next;
        } else {
            return Some(word).filter(|w| !w.is_empty());
        }
    }
}

/// What a gloss of an edition with `scrub_glosses` set is worth.
enum Gloss {
    Keep(String),
    /// A stub that sends the reader to this headword and defines nothing.
    Stub(String),
    Drop,
}

/// The headword a variant character's stub gloss points to: the gloss opens with
/// 關於「word」的發音和釋義，請見「target」 and nothing else is the entry's own definition.
fn stub_target(g: &str, word: &str) -> Option<String> {
    let rest = g.trim().strip_prefix("關於「")?.strip_prefix(word)?;
    let rest = rest.strip_prefix("」的發音和釋義，請見「")?;
    Some(rest.chars().take_while(|c| c.is_alphabetic()).collect())
}

/// Strips the `__MAGIC__` words, drops page markup the extraction left in a gloss, and turns the
/// stub of a variant character into the headword it points to.
fn scrub(g: &str, word: &str) -> Gloss {
    if g.contains("====") || g.contains("\n*") {
        return Gloss::Drop;
    }
    let mut out = String::new();
    let mut rest = g;
    while let Some(i) = rest.find("__") {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 2..];
        match tail.find("__") {
            Some(j) if tail[..j].chars().all(|c| c.is_ascii_uppercase()) => rest = &tail[j + 2..],
            _ => {
                out.push_str("__");
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    if let Some(target) = stub_target(&out, word) {
        return Gloss::Stub(target);
    }
    let out = out.trim();
    if out.is_empty() {
        Gloss::Drop
    } else {
        Gloss::Keep(out.to_string())
    }
}

fn absorb(scan: &mut Scan, line: Line, lang: &Language, entry_forms: bool) {
    let (code, capital_names, spaced) = (lang.code, lang.capital_names, lang.spaced_headwords());
    let (form_categories, placeholders) = (lang.form_categories, lang.placeholders);
    let own = line.lang_code == code || lang.shared_codes.contains(&line.lang_code.as_str());
    if (!line.lang_code.is_empty() && !own) || line.word.is_empty() {
        return;
    }
    let skipped =
        SKIPPED_POS.contains(&line.pos.as_str()) && !lang.kept_pos.contains(&line.pos.as_str());
    let ignore_glosses = skipped && lang.glossless_chars && line.pos == "character";
    if skipped && !ignore_glosses || !is_plain_word(&line.word, spaced) {
        return;
    }
    if capital_names && line.word.chars().next().is_some_and(char::is_uppercase) {
        return;
    }
    let mut text = String::new();
    let mut senses = Vec::new();
    let mut stub_seen = false;
    let mut seen = HashSet::new();
    let pos = Some(line.pos.clone()).filter(|p| !p.is_empty() && p != "unknown");
    for sense in &line.senses {
        let target = sense
            .form_of
            .iter()
            .chain(&sense.alt_of)
            .find(|t| !t.word.trim().is_empty());
        let category_form = sense.categories.iter().any(|c| match c {
            Category::Name(n) => form_categories.contains(&n.as_str()),
            Category::Other(_) => false,
        });
        let gloss_base = sense
            .glosses
            .first()
            .and_then(|g| base_after_of(g))
            .filter(|b| category_form && is_plain_word(b, spaced) && *b != line.word);
        let is_form = !sense.form_of.is_empty()
            || !sense.alt_of.is_empty()
            || sense
                .tags
                .iter()
                .any(|t| SKIPPED_TAGS.contains(&t.as_str()));
        let misspelled = sense.tags.iter().any(|t| t == "misspelling");
        if let (Some(t), false) = (target, misspelled) {
            let base = t.word.trim().to_string();
            if is_plain_word(&base, spaced) && base != line.word {
                scan.forms.push((line.word.clone(), base));
            }
        }
        if is_form {
            continue;
        }
        let kept = sense
            .glosses
            .iter()
            .filter(|g| !placeholders.iter().any(|p| g.starts_with(p)));
        if let Some(base) = gloss_base {
            scan.gloss_forms.push(GlossForm {
                word: line.word.clone(),
                base: base.to_string(),
                pos: pos.clone(),
                glosses: kept.cloned().collect(),
            });
            continue;
        }
        if ignore_glosses {
            continue;
        }
        for g in kept {
            let scrubbed;
            let g = if lang.scrub_glosses {
                match scrub(g, &line.word) {
                    Gloss::Keep(k) => {
                        scrubbed = k;
                        &scrubbed
                    }
                    Gloss::Stub(base) => {
                        stub_seen = true;
                        if is_plain_word(&base, spaced) && base != line.word {
                            scan.forms.push((line.word.clone(), base));
                        }
                        continue;
                    }
                    Gloss::Drop => continue,
                }
            } else {
                g
            };
            // A subsense repeats its parent's gloss before its own.
            if !seen.insert(g.clone()) {
                continue;
            }
            senses.push(Part {
                pos: pos.clone(),
                range: text.len()..text.len() + g.len(),
                ..Part::default()
            });
            text.push_str(g);
            text.push('\n');
        }
    }
    let bare = lang.glossless_chars
        && !stub_seen
        && line.word.chars().count() == 1
        && line
            .senses
            .iter()
            .all(|s| s.form_of.is_empty() && s.alt_of.is_empty());
    if stub_seen {
        scan.stubbed.insert(line.word.clone());
    }
    if text.trim().is_empty() && !bare {
        return;
    }
    if entry_forms {
        for f in line.forms.iter().filter(|f| {
            !f.tags
                .iter()
                .any(|t| lang.reading_tags.contains(&t.as_str()))
        }) {
            let form = f.form.replace('\u{301}', "");
            if is_plain_word(&form, spaced) && form != line.word {
                scan.forms.push((form, line.word.clone()));
            }
        }
    }
    let entry = Entry {
        headwords: vec![line.word],
        text,
        senses,
        hidden: Vec::new(),
        unlinked: Vec::new(),
    };
    if bare && entry.text.trim().is_empty() {
        scan.bare.push(entry);
    } else {
        if lang.glossless_chars {
            scan.used.extend(entry.text.chars());
        }
        scan.entries.push(entry);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::Graph;
    use crate::language::{
        CHINESE, CZECH, DUTCH, ENGLISH, FRENCH, GREEK, ITALIAN, JAPANESE, Language, POLISH,
        PORTUGUESE, RUSSIAN, SIMPLE_ENGLISH, SPANISH,
    };
    use crate::source::SOURCES;

    const FIXTURE: &str = include_str!("../../tests/fixtures/wiktionary.jsonl");

    fn fixture() -> Scan {
        scan_lines(FIXTURE.as_bytes(), &ENGLISH, false).unwrap()
    }

    fn text_of<'a>(s: &'a Scan, w: &str) -> Vec<&'a str> {
        s.entries
            .iter()
            .filter(|e| e.headwords[0] == w)
            .map(|e| e.text.as_str())
            .collect()
    }

    #[test]
    fn a_parent_gloss_repeated_by_its_subsenses_is_kept_once() {
        let data = r#"{"word": "strike", "lang_code": "en", "pos": "verb", "senses": [{"glosses": ["To have a sharp effect."]}, {"glosses": ["To have a sharp effect.", "To hit."]}, {"glosses": ["To have a sharp effect.", "To delete."]}, {"glosses": ["To hit."]}]}
"#;
        let s = scan_lines(data.as_bytes(), &ENGLISH, false).unwrap();
        assert_eq!(
            text_of(&s, "strike"),
            ["To have a sharp effect.\nTo hit.\nTo delete.\n"]
        );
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
        let (entries, forms) = parse(&path, &ENGLISH, false).unwrap();
        assert_eq!(entries.len(), fixture().entries.len());
        assert_eq!(forms, fixture().forms);
        assert!(parse(&path.with_extension("missing"), &ENGLISH, false).is_err());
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
        let s = scan_lines(&data[..], &ENGLISH, false).unwrap();
        assert_eq!(s.malformed, 1);
        assert_eq!(s.entries.len(), 2);
    }

    // Lines from kaikki.org's Wiktionary extractions (CC BY-SA 4.0).
    const FR: &str = include_str!("../../tests/fixtures/wiktionary-fr.jsonl");
    const DE: &str = include_str!("../../tests/fixtures/wiktionary-de.jsonl");
    const RU: &str = include_str!("../../tests/fixtures/wiktionary-ru.jsonl");

    const NL: &str = include_str!("../../tests/fixtures/wiktionary-nl.jsonl");
    const PL: &str = include_str!("../../tests/fixtures/wiktionary-pl.jsonl");
    const CS: &str = include_str!("../../tests/fixtures/wiktionary-cs.jsonl");
    const EL: &str = include_str!("../../tests/fixtures/wiktionary-el.jsonl");
    const NATIVE: [(&str, &str); 7] = [
        (FR, "fr"),
        (DE, "de"),
        (RU, "ru"),
        (NL, "nl"),
        (PL, "pl"),
        (CS, "cs"),
        (EL, "el"),
    ];

    fn native(data: &str, code: &str, entry_forms: bool) -> Scan {
        let lang = SOURCES
            .iter()
            .find(|i| i.lang.code == code)
            .map_or(&ENGLISH, |i| i.lang);
        scan_lines(data.as_bytes(), lang, entry_forms).unwrap()
    }

    fn has_pair(s: &Scan, form: &str, base: &str) -> bool {
        s.forms.contains(&(form.to_string(), base.to_string()))
    }

    #[test]
    fn native_editions_keep_only_their_own_language() {
        for (data, code, other) in [(FR, "fr", "dog"), (DE, "de", "species")] {
            let s = native(data, code, false);
            assert!(text_of(&s, other).is_empty(), "{other}");
            assert_eq!(s.malformed, 0);
        }
        assert!(text_of(&native(FR, "en", false), "accueil").is_empty());
        assert!(!text_of(&native(FR, "en", false), "dog").is_empty());
    }

    #[test]
    fn redirect_lines_have_no_word_and_are_not_malformed() {
        for (data, code) in NATIVE {
            let s = native(data, code, false);
            assert_eq!(s.malformed, 0);
            let redirects: String = data
                .lines()
                .filter(|l| l.contains("hard-redirect"))
                .map(|l| format!("{l}\n"))
                .collect();
            assert!(!redirects.is_empty());
            let s = native(&redirects, code, true);
            assert_eq!(s.malformed, 0);
            assert!(s.entries.is_empty() && s.forms.is_empty());
        }
    }

    #[test]
    fn french_keeps_lemma_senses_and_drops_forms_and_characters() {
        let s = native(FR, "fr", false);
        assert!(text_of(&s, "accueil")[0].contains("Lieu où sont accueillies"));
        assert!(text_of(&s, "lire")[0].contains("Interpréter des informations"));
        for w in ["encyclopédie", "bar", "O"] {
            assert!(text_of(&s, w).is_empty(), "{w}");
        }
        assert!(has_pair(&s, "encyclopédie", "encyclopédier"));
        assert!(has_pair(&s, "bar", "bard"));
    }

    #[test]
    fn german_alt_of_without_glosses_still_records_the_pair() {
        let s = native(DE, "de", false);
        assert!(has_pair(&s, "Mohr", "Moor"));
        assert!(has_pair(&s, "lieben", "lieb"));
        assert!(text_of(&s, "lieben")[0].contains("Zuneigung"));
        assert_eq!(text_of(&s, "lieben").len(), 1);
        assert!(text_of(&s, "Tribus")[0].contains("Wahlbezirk"));
    }

    #[test]
    fn russian_skips_no_gloss_entries_and_records_form_of() {
        let s = native(RU, "ru", false);
        assert!(text_of(&s, "это").is_empty());
        assert!(text_of(&s, "деньги").is_empty());
        assert!(has_pair(&s, "деньги", "деньга"));
        assert!(text_of(&s, "да")[0].contains("утвердительный ответ"));
    }

    #[test]
    fn entry_forms_add_single_word_inflections_of_the_headword() {
        let s = native(DE, "de", true);
        assert!(has_pair(&s, "Triben", "Tribus"));
        assert!(has_pair(&s, "liebst", "lieben"));
        assert!(!s.forms.iter().any(|(f, _)| f == "liebe!"));
        let s = native(FR, "fr", true);
        assert!(has_pair(&s, "accueils", "accueil"));
        assert!(has_pair(&s, "lisant", "lire"));
        assert!(
            !s.forms
                .iter()
                .any(|(f, _)| f.contains(' ') || f.contains('\u{2019}'))
        );
        assert!(!s.forms.iter().any(|(f, b)| f == b));
        assert!(
            !native(FR, "fr", false)
                .forms
                .iter()
                .any(|(f, _)| f == "accueils")
        );
    }

    #[test]
    fn russian_drops_capitalised_headwords_as_names() {
        let s = native(RU, "ru", false);
        assert!(text_of(&s, "Иван").is_empty());
        assert!(!text_of(&s, "да").is_empty());
        let s = scan_lines(
            RU.as_bytes(),
            &Language {
                capital_names: false,
                ..RUSSIAN
            },
            false,
        )
        .unwrap();
        assert!(!text_of(&s, "Иван").is_empty());
    }

    #[test]
    fn entry_forms_drop_russian_stress_marks() {
        let s = native(RU, "ru", true);
        assert!(has_pair(&s, "публицисты", "публицист"));
        assert!(has_pair(&s, "публициста", "публицист"));
        assert!(!s.forms.iter().any(|(f, _)| f.contains('\u{301}')));
    }

    // Lines from kaikki.org's extractions of the Japanese, Chinese and Vietnamese Wiktionaries.
    const JA: &str = include_str!("../../tests/fixtures/wiktionary-ja.jsonl");
    const ZH: &str = include_str!("../../tests/fixtures/wiktionary-zh.jsonl");
    const VI: &str = include_str!("../../tests/fixtures/wiktionary-vi.jsonl");

    fn has_entry(s: &Scan, w: &str) -> bool {
        s.entries.iter().any(|e| e.headwords[0] == w)
    }

    #[test]
    fn japanese_reads_kanji_entries_and_drops_readings_and_kanji_spellings() {
        let s = native(JA, "ja", true);
        assert_eq!(s.malformed, 0);
        assert!(text_of(&s, "青").iter().any(|t| t.contains("グリーン")));
        assert!(text_of(&s, "青").iter().any(|t| t.contains("若い")));
        assert!(has_pair(&s, "今日", "きょう"));
        assert!(!text_of(&s, "今日").iter().any(|t| t.contains("漢字表記")));
        assert!(!s.forms.iter().any(|(f, b)| f == "あお" && b == "青"));
        let with_readings = Language {
            reading_tags: &[],
            ..JAPANESE
        };
        let s = scan_lines(JA.as_bytes(), &with_readings, true).unwrap();
        assert!(has_pair(&s, "あお", "青"));
    }

    #[test]
    fn japanese_keeps_a_proper_name_beside_its_noun_and_maps_kanji_spellings_to_the_kana_entry() {
        let s = native(JA, "ja", true);
        assert!(text_of(&s, "日本").len() >= 2);
        assert!(has_pair(&s, "似る", "にる"));
        assert!(has_pair(&s, "煮る", "にる"));
    }

    #[test]
    fn chinese_turns_a_see_stub_into_a_form_pair_and_strips_magic_words() {
        let s = native(ZH, "zh", true);
        assert!(has_pair(&s, "镭", "鐳"));
        assert!(!has_entry(&s, "镭"));
        assert!(s.entries.iter().all(|e| !e.text.contains("__")));
        assert!(has_pair(&s, "电脑", "電腦"));
    }

    #[test]
    fn chinese_keeps_a_character_with_no_gloss_only_when_a_gloss_uses_it() {
        let s = native(ZH, "zh", true);
        assert!(
            s.entries
                .iter()
                .any(|e| e.headwords[0] == "因" && e.text.is_empty())
        );
        let plain = Language {
            glossless_chars: false,
            ..CHINESE
        };
        let s = scan_lines(ZH.as_bytes(), &plain, true).unwrap();
        assert!(!s.entries.iter().any(|e| e.text.is_empty()));
    }

    #[test]
    fn chinese_ignores_the_boilerplate_gloss_of_a_character_entry() {
        let data = r#"{"word": "頔", "lang_code": "mul", "pos": "character", "senses": [{"glosses": ["頔（頁部+5畫，共14畫）"]}]}
{"word": "頁", "lang_code": "zh", "pos": "noun", "senses": [{"glosses": ["頔"]}]}
"#;
        let s = scan_lines(data.as_bytes(), &CHINESE, true).unwrap();
        assert!(s.entries.iter().all(|e| !e.text.contains("頁部")));
        assert!(
            s.entries
                .iter()
                .any(|e| e.headwords[0] == "頔" && e.text.is_empty())
        );
    }

    #[test]
    fn vietnamese_keeps_multi_syllable_headwords_and_skips_proper_names() {
        let s = native(VI, "vi", true);
        assert!(has_entry(&s, "xin chào"));
        assert!(has_entry(&s, "chất lỏng"));
        assert_eq!(text_of(&s, "Việt Nam"), ["Thuộc về nước Việt Nam.\n"]);
        assert!(text_of(&s, "mắt").iter().all(|t| t.is_empty()));
        assert!(!is_plain_word("xin chào", false));
        assert!(is_plain_word("xin chào", true));
        assert!(!is_plain_word("xin  chào", true) && !is_plain_word(" xin", true));
    }

    #[test]
    fn category_marked_inflections_are_dropped_and_point_at_their_base() {
        let data = concat!(
            "{\"word\": \"cats\", \"pos\": \"noun\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"The plural form of cat; more than one cat.\"], \"categories\": [\"Plurals\"]}]}\n",
            "{\"word\": \"cat\", \"pos\": \"noun\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"A small animal.\"], \"categories\": [{\"name\": \"Animals\"}]}]}\n",
        );
        let marked = scan_lines(
            data.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &["Plurals"],
                placeholders: &[],
                ..ENGLISH
            },
            false,
        )
        .unwrap();
        assert!(text_of(&marked, "cats").is_empty());
        assert!(has_pair(&marked, "cats", "cat"));
        assert_eq!(text_of(&marked, "cat"), ["A small animal.\n"]);
        let plain = scan_lines(
            data.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &[],
                placeholders: &[],
                ..ENGLISH
            },
            false,
        )
        .unwrap();
        assert!(!text_of(&plain, "cats").is_empty() && plain.forms.is_empty());
    }

    const SIMPLE: &str = include_str!("../../tests/fixtures/wiktionary-simple.jsonl");
    const PT: &str = include_str!("../../tests/fixtures/wiktionary-pt.jsonl");
    const ES: &str = include_str!("../../tests/fixtures/wiktionary-es.jsonl");
    const IT: &str = include_str!("../../tests/fixtures/wiktionary-it.jsonl");

    fn scan_with(data: &str, lang: &Language) -> Scan {
        scan_lines(data.as_bytes(), lang, true).unwrap()
    }

    fn edge(s: &Scan, lang: &Language, from: &str, to: &str) -> bool {
        let (g, _) = Graph::build(&s.entries, &s.forms, lang);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        g.out(id(from)).contains(&(id(to) as u32))
    }

    #[test]
    fn simple_english_drops_inflected_entries_marked_only_by_category() {
        let s = scan_with(SIMPLE, &SIMPLE_ENGLISH);
        assert_eq!(s.malformed, 0);
        for w in ["went", "Paris", "scizzors"] {
            assert!(text_of(&s, w).is_empty(), "{w}");
        }
        assert_eq!(text_of(&s, "canvases"), ["plural of canvas\n"]);
        assert!(has_pair(&s, "canvases", "canvas"));
        assert!(has_pair(&s, "went", "go"));
        assert!(has_pair(&s, "blues", "blue"));
        let hit = text_of(&s, "hit");
        assert_eq!(hit.len(), 1);
        assert!(hit[0].contains("flirt"));
        let blues = text_of(&s, "blues");
        assert!(blues[0].contains("feeling of sadness") && !blues[0].contains("plural form"));
        let plain = scan_lines(
            SIMPLE.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &[],
                placeholders: &[],
                ..ENGLISH
            },
            true,
        )
        .unwrap();
        assert!(!text_of(&plain, "went").is_empty());
    }

    #[test]
    fn a_form_sense_with_no_other_base_stays_a_definition() {
        let s = scan_with(SIMPLE, &SIMPLE_ENGLISH);
        assert!(text_of(&s, "hit")[0].contains("The past tense and past participle of hit."));
        assert!(!s.forms.iter().any(|(f, b)| f == b));
        let data = concat!(
            "{\"word\": \"pants\", \"pos\": \"noun\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"Garments you wear on your legs.\"], \"categories\": [\"Plurals\"]}]}\n",
            "{\"word\": \"pant\", \"pos\": \"verb\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"To breathe hard.\"]}]}\n",
        );
        let s = scan_lines(
            data.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &["Plurals"],
                placeholders: &[],
                ..ENGLISH
            },
            false,
        )
        .unwrap();
        assert_eq!(text_of(&s, "pants"), ["Garments you wear on your legs.\n"]);
    }

    #[test]
    fn glosses_pass_over_filler_before_the_base_and_the_base_must_be_a_headword() {
        assert_eq!(base_after_of("The past tense of to be."), Some("be"));
        assert_eq!(
            base_after_of("The past participle of the verb run."),
            Some("run")
        );
        assert_eq!(
            base_after_of("The plural form of word; more than one word."),
            Some("word")
        );
        assert_eq!(base_after_of("The past tense of verb."), Some("verb"));
        let data = concat!(
            "{\"word\": \"was\", \"pos\": \"verb\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"The past tense of to be.\"], \"categories\": [\"Past tense forms\"]}]}\n",
            "{\"word\": \"ran\", \"pos\": \"verb\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"The past tense of run.\"], \"categories\": [\"Past tense forms\"]}]}\n",
            "{\"word\": \"be\", \"pos\": \"verb\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"To exist.\"]}]}\n",
        );
        let cats = &["Past tense forms"];
        let s = scan_lines(
            data.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: cats,
                placeholders: &[],
                ..ENGLISH
            },
            false,
        )
        .unwrap();
        assert!(has_pair(&s, "was", "be"));
        assert!(!has_pair(&s, "ran", "run"));
        assert_eq!(text_of(&s, "ran"), ["The past tense of run.\n"]);
        assert!(text_of(&s, "was").is_empty());
    }

    #[test]
    fn a_gloss_that_does_not_name_a_form_is_not_an_inflection() {
        assert_eq!(base_after_of("Pants are a thing made of cloth"), None);
        assert_eq!(
            base_after_of("The third-person singular of go."),
            Some("go")
        );
        assert_eq!(
            base_after_of("A pair of pants; the plural form of pant."),
            Some("pant")
        );
        assert_eq!(
            base_after_of("Something worn by many of the people who wear the plural form of it"),
            None
        );
        let data = concat!(
            "{\"word\": \"pants\", \"pos\": \"noun\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"Pants are a thing made of cloth\"], \"categories\": [\"Plurals\"]}]}\n",
            "{\"word\": \"cloth\", \"pos\": \"noun\", \"lang_code\": \"en\", \"senses\": [{\"glosses\": [\"Woven fabric.\"]}]}\n",
        );
        let s = scan_lines(
            data.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &["Plurals"],
                placeholders: &[],
                ..ENGLISH
            },
            false,
        )
        .unwrap();
        assert_eq!(text_of(&s, "pants"), ["Pants are a thing made of cloth\n"]);
        assert!(!has_pair(&s, "pants", "cloth"));
    }

    #[test]
    fn simple_english_keeps_determiners_that_mention_plural() {
        let s = scan_with(SIMPLE, &SIMPLE_ENGLISH);
        assert!(text_of(&s, "the")[0].contains("your listener will know"));
    }

    #[test]
    fn simple_english_resolves_an_irregular_form_through_the_pair() {
        let mut s = scan_with(SIMPLE, &SIMPLE_ENGLISH);
        s.entries.push(Entry::new(
            vec!["trip".to_string()],
            "Where the people went.".to_string(),
        ));
        assert!(edge(&s, &SIMPLE_ENGLISH, "go", "trip"));
    }

    #[test]
    fn portuguese_files_names_as_capitalised_nouns_and_forms_by_form_of() {
        let s = scan_with(PT, &PORTUGUESE);
        assert_eq!(s.malformed, 0);
        assert!(text_of(&s, "Silvestre").is_empty());
        let kept = scan_lines(
            PT.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &[],
                placeholders: &[],
                ..PORTUGUESE
            },
            true,
        )
        .unwrap();
        assert!(!text_of(&kept, "Silvestre").is_empty());
        assert!(text_of(&s, "livre")[0].contains("faculdade de agir"));
        assert_eq!(text_of(&s, "livre").len(), 1);
        assert!(has_pair(&s, "livre", "livrar"));
        assert!(has_pair(&s, "livrasse", "livrar"));
        assert!(text_of(&s, "do")[0].contains("contração da preposição de"));
        assert!(text_of(&s, "pelo")[0].contains("per com o artigo"));
    }

    #[test]
    fn portuguese_elides_d_before_an_apostrophe() {
        let s = scan_with(PT, &PORTUGUESE);
        assert!(edge(&s, &PORTUGUESE, "água", "ducha"));
        let plain = Language {
            elisions: &[],
            ..PORTUGUESE
        };
        assert!(!edge(&s, &plain, "água", "ducha"));
    }

    #[test]
    fn spanish_skips_names_by_pos_and_keeps_capitalised_nouns() {
        let s = scan_with(ES, &SPANISH);
        assert_eq!(s.malformed, 0);
        assert!(text_of(&s, "Alemania").is_empty());
        assert!(text_of(&s, "Papa")[0].contains("Grafía alternativa"));
        assert!(text_of(&s, "del")[0].contains("Contracción de la preposición"));
        assert!(has_pair(&s, "libros", "libro"));
        assert!(has_pair(&s, "libro", "librar"));
        assert_eq!(text_of(&s, "libro").len(), 1);
    }

    #[test]
    fn italian_elisions_link_a_gloss_to_the_elided_headword() {
        let s = scan_with(IT, &ITALIAN);
        assert_eq!(s.malformed, 0);
        assert!(text_of(&s, "Italia").is_empty());
        assert!(!text_of(&s, "Digitale").is_empty());
        assert!(text_of(&s, "Numididi").is_empty());
        let kept = scan_lines(
            IT.as_bytes(),
            &Language {
                capital_names: false,
                form_categories: &[],
                placeholders: &[],
                ..ITALIAN
            },
            true,
        )
        .unwrap();
        assert!(!text_of(&kept, "Numididi").is_empty());
        assert!(text_of(&s, "dello")[0].contains("contrazione di di e lo"));
        assert!(has_pair(&s, "libri", "libro"));
        let (g, _) = Graph::build(&s.entries, &s.forms, &ITALIAN);
        assert!(g.words.contains(&"Digitale".to_string()));
        assert!(edge(&s, &ITALIAN, "anno", "febbraio"));
        let plain = Language {
            elisions: &[],
            ..ITALIAN
        };
        assert!(!edge(&s, &plain, "anno", "febbraio"));
    }

    #[test]
    fn french_elision_links_a_gloss_to_the_elided_headword() {
        let entry = |w: &str, text: &str| Entry::new(vec![w.to_string()], text.to_string());
        let entries = [
            entry("accueil", "Lieu d\u{2019}accueil de l'homme."),
            entry("homme", "Être humain."),
        ];
        let edges = |lang: &Language| {
            let (g, _) = Graph::build(&entries, &[], lang);
            let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
            (g.self_loop[id("accueil")], g.out(id("homme")).len())
        };
        assert_eq!(edges(&FRENCH), (true, 1));
        let plain = Language {
            elisions: &[],
            ..FRENCH
        };
        assert_eq!(edges(&plain), (false, 0));
    }

    fn linked(lang: &Language, data: &str, from: &str, to: &str, entry_forms: bool) -> bool {
        let s = scan_lines(data.as_bytes(), lang, entry_forms).unwrap();
        let (g, _) = Graph::build(&s.entries, &s.forms, lang);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        g.out(id(from)).contains(&(id(to) as u32))
    }

    fn drops_name_keeps_word(lang: Language, data: &str, name: &str, word: &str) {
        let kept = scan_lines(data.as_bytes(), &lang, false).unwrap();
        assert!(text_of(&kept, name).is_empty(), "{name}");
        assert!(!text_of(&kept, word).is_empty(), "{word}");
        let names = Language {
            capital_names: false,
            ..lang
        };
        let all = scan_lines(data.as_bytes(), &names, false).unwrap();
        assert!(!text_of(&all, name).is_empty(), "{name}");
    }

    #[test]
    fn the_new_editions_keep_only_their_own_language() {
        for (data, code) in [(NL, "nl"), (PL, "pl"), (CS, "cs"), (EL, "el")] {
            assert!(!native(data, code, false).entries.is_empty());
            let other = native(data, "en", true);
            assert!(other.entries.is_empty() && other.forms.is_empty(), "{code}");
            assert_eq!(other.malformed, 0);
        }
    }

    #[test]
    fn dutch_plurals_link_through_form_of_entries_and_the_forms_list() {
        let s = native(NL, "nl", false);
        assert!(has_pair(&s, "computersystemen", "computersysteem"));
        assert!(linked(
            &DUTCH,
            NL,
            "computersysteem",
            "systeembeheer",
            false
        ));
        assert!(linked(&DUTCH, NL, "computersysteem", "systeembeheer", true));
        assert!(!has_pair(
            &native(NL, "nl", false),
            "computersysteempje",
            "computersysteem"
        ));
        assert!(has_pair(
            &native(NL, "nl", true),
            "computersysteempje",
            "computersysteem"
        ));
        drops_name_keeps_word(DUTCH, NL, "Bangkokker", "systeembeheer");
    }

    #[test]
    fn polish_inflections_come_from_the_forms_list() {
        assert!(!linked(&POLISH, PL, "wprowadzanie", "wlewnik", false));
        assert!(linked(&POLISH, PL, "wprowadzanie", "wlewnik", true));
        drops_name_keeps_word(POLISH, PL, "Ardenka", "wlewnik");
        assert!(text_of(&native(PL, "pl", false), "Warszawa").is_empty());
    }

    #[test]
    fn czech_inflections_come_from_the_forms_list() {
        assert!(!linked(&CZECH, CS, "obilnina", "zrní", false));
        assert!(linked(&CZECH, CS, "obilnina", "zrní", true));
        drops_name_keeps_word(CZECH, CS, "Hannover", "zrní");
        assert!(has_pair(&native(CS, "cs", false), "zrní", "zrnit"));
    }

    #[test]
    fn czech_names_keep_their_spelling_when_kept() {
        let kept = Language {
            capital_names: false,
            ..CZECH
        };
        let s = scan_lines(CS.as_bytes(), &kept, false).unwrap();
        let (g, _) = Graph::build(&s.entries, &[], &kept);
        assert!(g.words.iter().any(|w| w == "Hannover"));
        assert!(!g.words.iter().any(|w| w == "hannover"));
    }

    #[test]
    fn greek_plurals_link_through_form_of_entries_and_the_forms_list() {
        assert!(has_pair(&native(EL, "el", false), "ζώα", "ζώο"));
        assert!(linked(&GREEK, EL, "ζώο", "ζωολογία", false));
        assert!(linked(&GREEK, EL, "ζώο", "ζωολογία", true));
        drops_name_keeps_word(GREEK, EL, "Μπαλί", "ζωολογία");
    }

    #[test]
    fn greek_capitalised_and_final_sigma_tokens_link_to_the_lowercase_headword() {
        let entry = |w: &str, text: &str| Entry::new(vec![w.to_string()], text.to_string());
        let entries = [
            entry("λόγος", "Ζώο ΛΌΓΟΣ."),
            entry("ζώο", "έμβιο ον"),
            entry("ον", "ζώο"),
        ];
        let (g, _) = Graph::build(&entries, &[], &GREEK);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert!(g.out(id("ζώο")).contains(&(id("λόγος") as u32)));
        assert!(g.self_loop[id("λόγος")]);
    }

    const STUB: &str = r#"{"word": "镭", "lang_code": "mul", "pos": "character", "senses": [{"tags": ["no-gloss"]}]}
{"word": "镭", "lang_code": "zh", "pos": "unknown", "senses": [{"glosses": ["__NOTITLECONVERT__\n 關於「镭」的發音和釋義，請見「鐳（放射性金屬元素）」。\n（此字是「鐳」的簡化字。）"]}]}
{"word": "鐳", "lang_code": "zh", "pos": "noun", "senses": [{"glosses": ["放射性金屬元素"]}]}
{"word": "礦", "lang_code": "zh", "pos": "noun", "senses": [{"glosses": ["含有镭的石頭"]}]}
{"word": "說", "lang_code": "zh", "pos": "verb", "senses": [{"glosses": ["讀音不同，請見「鐳」的說明"]}]}
"#;

    #[test]
    fn a_stub_character_used_in_a_gloss_is_not_a_node_and_resolves_to_its_target() {
        let s = scan_lines(STUB.as_bytes(), &CHINESE, true).unwrap();
        assert!(!has_entry(&s, "镭"));
        assert!(has_pair(&s, "镭", "鐳"));
        let (g, _) = Graph::build(&s.entries, &s.forms, &CHINESE);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert!(!g.words.iter().any(|w| w == "镭"));
        assert!(g.out(id("鐳")).contains(&(id("礦") as u32)));
    }

    #[test]
    fn only_a_gloss_made_of_the_stub_redirects() {
        let s = scan_lines(STUB.as_bytes(), &CHINESE, true).unwrap();
        assert!(text_of(&s, "說")[0].contains("請見「鐳」的說明"));
        assert!(!has_pair(&s, "說", "鐳"));
        assert_eq!(
            stub_target("關於「镭」的發音和釋義，請見「鐳」。", "镭").as_deref(),
            Some("鐳")
        );
        assert_eq!(
            stub_target("關於「汤」的發音和釋義，請見「湯」。", "镭"),
            None
        );
    }

    #[test]
    fn unknown_parts_of_speech_carry_no_label() {
        let data = r#"{"word": "a", "lang_code": "en", "pos": "unknown", "senses": [{"glosses": ["x"]}]}
{"word": "b", "lang_code": "en", "pos": "noun", "senses": [{"glosses": ["y"]}]}
"#;
        let s = scan_lines(data.as_bytes(), &ENGLISH, false).unwrap();
        let pos = |w: &str| {
            s.entries
                .iter()
                .find(|e| e.headwords[0] == w)
                .unwrap()
                .senses[0]
                .pos
                .clone()
        };
        assert_eq!(pos("a"), None);
        assert_eq!(pos("b").as_deref(), Some("noun"));
    }
}
