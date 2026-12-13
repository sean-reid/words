use super::{Entry, Forms, Sense as Part};
use crate::language::Language;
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
    forms: Forms,
    malformed: usize,
}

/// Parses the kaikki.org JSONL extraction of a Wiktionary edition in one streaming pass, keeping the
/// entries of `lang` (the edition's own language, matched on `lang_code`; a line without one is kept).
/// Returns the entries and the (form, base) pairs from form-of and alt-of senses, sorted and unique;
/// with `entry_forms`, also the single-word entries of each lemma's `forms` list.
/// With `lang.capital_names`, entries whose headword is capitalised are dropped as proper names.
/// Unparseable lines are skipped and counted on stderr.
pub fn parse(
    input: &Path,
    lang: &Language,
    entry_forms: bool,
) -> anyhow::Result<(Vec<Entry>, Forms)> {
    let file =
        std::fs::File::open(input).with_context(|| format!("reading {}", input.display()))?;
    let scan = scan_lines(
        BufReader::with_capacity(1 << 20, file),
        lang.code,
        entry_forms,
        lang.capital_names,
    )?;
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
    code: &str,
    entry_forms: bool,
    capital_names: bool,
) -> anyhow::Result<Scan> {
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
            Ok(line) => absorb(&mut scan, line, code, entry_forms, capital_names),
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

fn absorb(scan: &mut Scan, line: Line, code: &str, entry_forms: bool, capital_names: bool) {
    if (!line.lang_code.is_empty() && line.lang_code != code) || line.word.is_empty() {
        return;
    }
    if SKIPPED_POS.contains(&line.pos.as_str()) || !is_plain_word(&line.word) {
        return;
    }
    if capital_names && line.word.chars().next().is_some_and(char::is_uppercase) {
        return;
    }
    let mut text = String::new();
    let mut senses = Vec::new();
    let pos = Some(line.pos.clone()).filter(|p| !p.is_empty());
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
        if let (Some(t), false) = (target, misspelled) {
            let base = t.word.trim().to_string();
            if is_plain_word(&base) && base != line.word {
                scan.forms.push((line.word.clone(), base));
            }
        }
        if is_form {
            continue;
        }
        for g in &sense.glosses {
            senses.push(Part {
                pos: pos.clone(),
                range: text.len()..text.len() + g.len(),
                ..Part::default()
            });
            text.push_str(g);
            text.push('\n');
        }
    }
    if text.trim().is_empty() {
        return;
    }
    if entry_forms {
        for f in &line.forms {
            let form = f.form.replace('\u{301}', "");
            if is_plain_word(&form) && form != line.word {
                scan.forms.push((form, line.word.clone()));
            }
        }
    }
    scan.entries.push(Entry {
        headwords: vec![line.word],
        text,
        senses,
        hidden: Vec::new(),
        unlinked: Vec::new(),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::Graph;
    use crate::language::{CZECH, DUTCH, ENGLISH, FRENCH, GREEK, POLISH};
    use crate::source::SOURCES;

    const FIXTURE: &str = include_str!("../../tests/fixtures/wiktionary.jsonl");

    fn fixture() -> Scan {
        scan_lines(FIXTURE.as_bytes(), "en", false, false).unwrap()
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
        let s = scan_lines(&data[..], "en", false, false).unwrap();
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
        let names = SOURCES
            .iter()
            .find(|i| i.lang.code == code)
            .is_some_and(|i| i.lang.capital_names);
        scan_lines(data.as_bytes(), code, entry_forms, names).unwrap()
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
        let s = scan_lines(RU.as_bytes(), "ru", false, false).unwrap();
        assert!(!text_of(&s, "Иван").is_empty());
    }

    #[test]
    fn entry_forms_drop_russian_stress_marks() {
        let s = native(RU, "ru", true);
        assert!(has_pair(&s, "публицисты", "публицист"));
        assert!(has_pair(&s, "публициста", "публицист"));
        assert!(!s.forms.iter().any(|(f, _)| f.contains('\u{301}')));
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
        let s = scan_lines(data.as_bytes(), lang.code, entry_forms, lang.capital_names).unwrap();
        let (g, _) = Graph::build(&s.entries, &s.forms, lang);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        g.out(id(from)).contains(&(id(to) as u32))
    }

    fn drops_name_keeps_word(lang: &Language, data: &str, name: &str, word: &str) {
        let kept = scan_lines(data.as_bytes(), lang.code, false, lang.capital_names).unwrap();
        assert!(text_of(&kept, name).is_empty(), "{name}");
        assert!(!text_of(&kept, word).is_empty(), "{word}");
        let all = scan_lines(data.as_bytes(), lang.code, false, false).unwrap();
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
        drops_name_keeps_word(&DUTCH, NL, "Bangkokker", "systeembeheer");
    }

    #[test]
    fn polish_inflections_come_from_the_forms_list() {
        assert!(!linked(&POLISH, PL, "wprowadzanie", "wlewnik", false));
        assert!(linked(&POLISH, PL, "wprowadzanie", "wlewnik", true));
        drops_name_keeps_word(&POLISH, PL, "Ardenka", "wlewnik");
        assert!(text_of(&native(PL, "pl", false), "Warszawa").is_empty());
    }

    #[test]
    fn czech_inflections_come_from_the_forms_list() {
        assert!(!linked(&CZECH, CS, "obilnina", "zrní", false));
        assert!(linked(&CZECH, CS, "obilnina", "zrní", true));
        drops_name_keeps_word(&CZECH, CS, "Hannover", "zrní");
        assert!(has_pair(&native(CS, "cs", false), "zrní", "zrnit"));
    }

    #[test]
    fn czech_names_keep_their_spelling_when_kept() {
        let kept = Language {
            capital_names: false,
            ..CZECH
        };
        let s = scan_lines(CS.as_bytes(), "cs", false, false).unwrap();
        let (g, _) = Graph::build(&s.entries, &[], &kept);
        assert!(g.words.iter().any(|w| w == "Hannover"));
        assert!(!g.words.iter().any(|w| w == "hannover"));
    }

    #[test]
    fn greek_plurals_link_through_form_of_entries_and_the_forms_list() {
        assert!(has_pair(&native(EL, "el", false), "ζώα", "ζώο"));
        assert!(linked(&GREEK, EL, "ζώο", "ζωολογία", false));
        assert!(linked(&GREEK, EL, "ζώο", "ζωολογία", true));
        drops_name_keeps_word(&GREEK, EL, "Μπαλί", "ζωολογία");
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
}
