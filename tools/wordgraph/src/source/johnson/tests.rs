use super::quotes::MIN_CITATIONS;
use super::*;
use std::path::PathBuf;

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/johnson-mini.txt")
}

/// The fixture, read with the authors the real text names so often that they are known.
fn fixture_entries(crlf: bool) -> Vec<Entry> {
    let mut text = std::fs::read_to_string(fixture()).unwrap();
    for name in [
        "Spenser", "Addison", "Milton", "Dryden", "Locke", "Shakesp", "Hooker",
    ] {
        text.push_str(&format!("\nWE'ED. n. s. A plant. {name}.\n").repeat(MIN_CITATIONS));
    }
    if crlf {
        text = text.replace('\n', "\r\n");
    }
    let mut entries = parse_text(&text);
    entries.retain(|e| e.headwords[0] != "weed");
    entries
}

fn find<'a>(entries: &'a [Entry], word: &str, pos: &str) -> &'a Entry {
    entries
        .iter()
        .find(|e| {
            e.headwords[0] == word
                && e.senses
                    .first()
                    .is_some_and(|s| s.pos.as_deref() == Some(pos))
        })
        .unwrap_or_else(|| panic!("no {word} {pos}"))
}

fn shown(e: &Entry) -> Vec<&str> {
    e.senses.iter().map(|s| &e.text[s.range.clone()]).collect()
}

#[test]
fn rejoins_words_broken_at_a_line_end() {
    let lines = joined_lines("A writer of dic\u{ad}\ntionaries; a har\u{ad}\nmless drudge.\nNext.");
    assert_eq!(
        lines,
        ["A writer of dictionaries; a harmless drudge.", "Next."]
    );
}

#[test]
fn starts_at_the_dictionary_and_finds_every_entry() {
    let e = fixture_entries(false);
    let heads: Vec<&str> = e.iter().map(|e| e.headwords[0].as_str()).collect();
    assert_eq!(
        heads,
        [
            "abacke",
            "amid",
            "amidst",
            "alnagar",
            "lexicographer",
            "lexicography",
            "musick",
            "network",
            "never",
            "oats",
            "patron",
            "pension",
            "pension",
            "excise",
            "aband",
            "writer",
            "dictionary",
            "harmless",
            "tax"
        ]
    );
}

#[test]
fn drops_the_stress_mark_and_keeps_the_spelling() {
    let e = fixture_entries(false);
    assert_eq!(find(&e, "network", "n. s.").headwords, ["network"]);
    assert_eq!(find(&e, "musick", "n. s.").headwords, ["musick"]);
    assert_eq!(
        find(&e, "alnagar", "n. s.").headwords,
        ["alnagar", "alnager", "alneger"]
    );
    assert_eq!(clean_token("NE\u{2019}TWORK", false), "network");
    assert_eq!(clean_token("ALL'Y", false), "ally");
    assert_eq!(clean_token("UPO'N", false), "upon");
    assert_eq!(clean_token("AN'T", false), "an't");
}

#[test]
fn keeps_the_definitions_and_leaves_out_the_quotations() {
    let e = fixture_entries(false);
    assert_eq!(
        shown(find(&e, "lexicographer", "n. s.")),
        [
            "A writer of dictionaries; a harmless drudge, that busies himself in tracing the original, and detailing the signification of words."
        ]
    );
    assert_eq!(
        shown(find(&e, "network", "n. s.")),
        [
            "Any thing reticulated or decussated, at equal distances, with interstices between the intersections."
        ]
    );
    assert_eq!(
        shown(find(&e, "oats", "n. s.")),
        [
            "A grain, which in England is generally given to horses, but in Scotland supports the people. It is of the grass leaved tribe; the flowers have no petals, and are disposed in a loose panicle: the grain is eatable."
        ]
    );
    let pension = shown(find(&e, "pension", "n. s."));
    assert_eq!(pension.len(), 1);
    assert!(pension[0].ends_with("treason to his country."));
    assert_eq!(
        shown(find(&e, "pension", "v. a.")),
        ["To support by an arbitrary allowance."]
    );
    assert!(
        e.iter()
            .all(|e| !e.text.contains("Spenser") && !e.text.contains("Addison"))
    );
    assert_eq!(shown(find(&e, "abacke", "adv.")), ["obsolete.  Backwards."]);
}

#[test]
fn keeps_senses_as_numbered() {
    let e = fixture_entries(false);
    let patron = shown(find(&e, "patron", "n. s."));
    assert_eq!(patron.len(), 4);
    assert_eq!(patron[1], "A guardian saint.");
    assert_eq!(patron[2], "Advocate; defender; vindicator.");
    let never = shown(find(&e, "never", "adv."));
    assert_eq!(never.len(), 5);
    assert_eq!(never[0], "At no time.");
    assert_eq!(never[2], "In no degree.");
    assert!(never[1].starts_with("It is used in a form of speech"));
    assert!(!never[1].contains("Prior"));
}

#[test]
fn a_headword_with_no_text_takes_the_one_that_follows_it() {
    let e = fixture_entries(false);
    let amid = find(&e, "amid", "prep.");
    let amidst = find(&e, "amidst", "prep.");
    assert_eq!(shown(amid), shown(amidst));
    assert_eq!(amid.senses.len(), 3);
}

#[test]
fn text_before_the_first_number_leads_the_senses_after_it() {
    let e = parse_text(
        "A GENERAL\nDICTIONARY\n\nTo BETI'DE. v. n.\npret. It betided, or betid.\n1. To happen to.\n2. To come to pass.\n",
    );
    assert_eq!(e[0].senses.len(), 3);
    assert!(e[0].senses[0].label);
    assert!(!e[0].senses[1].label);
    assert_eq!(e[0].headwords, ["betide"]);
}

#[test]
fn page_headers_and_mixed_case_headwords_are_read() {
    let e = parse_text(
        "A GENERAL\nDICTIONARY\n\nNEV\n\nTo. adv. [to, Saxon.] Toward.\n\nNEV\n\nNE'VER. adv. At no time.\n",
    );
    let heads: Vec<&str> = e.iter().map(|e| e.headwords[0].as_str()).collect();
    assert_eq!(heads, ["to", "never"]);
}

#[test]
fn reads_curly_stress_marks_and_words_broken_at_a_line_end() {
    let text = "A GENERAL\nDICTIONARY\n\nLEXICO\u{2019}GRAPHER. n. s. [from lexicon.] A writer of dic\u{ad}\ntionaries; a harmless drudge.\nQuoted words. Watts.\n";
    let e = parse_text(text);
    assert_eq!(e[0].headwords, ["lexicographer"]);
    assert_eq!(
        shown(&e[0]),
        ["A writer of dictionaries; a harmless drudge."]
    );
}

#[test]
fn reads_crlf_text_the_same() {
    let (a, b) = (fixture_entries(false), fixture_entries(true));
    assert_eq!(a.len(), b.len());
    for (x, y) in a.iter().zip(&b) {
        assert_eq!(x.headwords, y.headwords);
        assert_eq!(x.text, y.text);
    }
}

fn one(text: &str) -> Vec<Entry> {
    parse_text(&format!("A GENERAL\nDICTIONARY\n\n{text}"))
}

#[test]
fn a_definition_runs_to_the_first_quotation_and_keeps_its_later_sentences() {
    let e = one(
        "NE'VER. adv. [etym.]\n1. First.\n2. It seems to have the sense of an adjective.\nNot any.\nHe answered him to never a word, insomuch that the governour\nmarvelled. Matt. xxvii. 14.\n3. It is much used in composition.\n",
    );
    assert_eq!(
        shown(&e[0]),
        [
            "First.",
            "It seems to have the sense of an adjective. Not any.",
            "It is much used in composition."
        ]
    );
}

#[test]
fn a_long_definition_is_not_cut_by_its_length() {
    let body = "word and another word to fill the line,\n".repeat(12);
    let e = one(&format!(
        "LONG. n. s. A {body}that ends here.\nIt is bare mechanism. Locke.\n"
    ));
    assert!(shown(&e[0])[0].ends_with("that ends here."));
}

#[test]
fn verse_that_opens_with_a_question_stays_out_of_the_definition() {
    let e = one(
        "UNPU'RGED. adj. Not purged.\nIs Brutus sick?\nAnd will he steal out of his wholesome bed,\nTo tempt the rheumy and unpurged air? Shakesp. Julius Caesar.\n",
    );
    assert_eq!(shown(&e[0]), ["Not purged."]);
}

#[test]
fn a_quotation_with_an_author_named_once_is_still_cut() {
    let e = one(
        "PEE'LER. n. s. [from peel.]\n2. A robber; a plunderer.\nYet otes with her sucking a peeler is found,\nBoth ill to the maister and worse to some ground.\nTusserish.\n",
    );
    assert_eq!(shown(&e[0]), ["A robber; a plunderer."]);
}

#[test]
fn a_short_capitalised_ending_is_kept_unless_it_is_a_citation() {
    let cited = "WE'ED. n. s. A plant. Ains.\n\n".repeat(MIN_CITATIONS);
    let text = format!(
        "{cited}ABA'CKE. adv. obsolete. Backwards.\nBut when they came, they drew abacke. Spens. Past.\n\nPO'RTGRAVE. n. s. The keeper of a gate. Obsolete.\n\nOA'TTHISTLE. n. s. [oat and thistle.] An herb. Ains.\n"
    );
    let e: Vec<Entry> = one(&text).into_iter().skip(MIN_CITATIONS).collect();
    assert_eq!(shown(&e[0]), ["obsolete. Backwards."]);
    assert_eq!(shown(&e[1]), ["The keeper of a gate. Obsolete."]);
    assert_eq!(shown(&e[2]), ["An herb."]);
}

#[test]
fn contractions_keep_their_apostrophe_and_stress_marks_go() {
    let e = one(
        "E'EN. adv. Contracted from even. See EVEN.\n\nO'ER. contracted from over. See OVER.\n\nI'M. Contracted from I am.\n\nABA'ND. v. a. [A word contracted from abandon.] To forsake.\n\nNE'ER. adv. [never.] At no time.\n",
    );
    let heads: Vec<&str> = e.iter().map(|e| e.headwords[0].as_str()).collect();
    assert_eq!(heads, ["e'en", "o'er", "i'm", "aband", "neer"]);
}

#[test]
fn a_soft_hyphen_before_a_blank_line_keeps_the_paragraph_break() {
    let lines = joined_lines("the end of a para\u{ad}\n\nNext paragraph.");
    assert_eq!(lines, ["the end of a para", "", "Next paragraph."]);
}

#[test]
fn a_headword_with_no_text_shares_only_with_a_headword_of_its_stem() {
    let e = one(
        "TE'NDENCE. n. s. [from tend.]\nTE'NDENCY. n. s. [from tend.]\n1. Direction towards an object.\nTAB. n. s. [etym.]\nZEBRA. n. s. A striped beast.\n",
    );
    assert_eq!(shown(&e[0]), ["Direction towards an object."]);
    assert!(e[2].senses.is_empty());
    assert_eq!(shown(&e[3]), ["A striped beast."]);
}

#[test]
fn a_quotation_line_is_not_a_headword_and_a_bracket_with_no_close_stops_at_its_line() {
    let e = one("ABBY. n. s. A house [of monks.\nSTAB. n. s. A thrust.\nShakespeare says so.\n");
    assert_eq!(e.len(), 2);
    assert_eq!(shown(&e[0]), ["A house"]);
    let e = one("DEEP. adj. [from the adjective.\n1. To make humble.\n");
    assert_eq!(shown(&e[0]), ["To make humble."]);
    assert_eq!(strip_brackets("a [b\nc] d"), "a  d");
    assert_eq!(strip_brackets("a [from b.\n1. To c.\n"), "a \n1. To c.\n");
    let long = format!("a [b{}c] d", "\nline".repeat(15));
    assert_eq!(strip_brackets(&long), "a  d");
}

#[test]
fn a_running_head_inside_an_entry_costs_only_its_line() {
    let e = one(
        "ABA'CKE. adv. [etym.] Backwards.\nABA\nMore of the same entry.\n\nABA'FT. adv. Behind.\n",
    );
    assert_eq!(e.len(), 2);
    assert_eq!(e[0].headwords, ["abacke"]);
}

#[test]
fn a_numbered_sense_may_skip_a_number() {
    let e = one("ONE. n. s. [etym.]\n1. First.\n3. Third.\n4. Fourth.\n");
    assert_eq!(shown(&e[0]), ["First.", "Third.", "Fourth."]);
}

#[test]
fn a_lower_case_alternate_needs_a_part_of_speech_after_it() {
    let e = one(
        "RA'DDOCK, or ruddock. n. s. A bird.\n\nHEARD, or hardly spoken, is sometimes initial.\n",
    );
    assert_eq!(e[0].headwords, ["raddock", "ruddock"]);
    assert_eq!(e[1].headwords, ["heard"]);
}

#[test]
#[ignore = "reads the LEME text named by WORDGRAPH_JOHNSON"]
fn the_real_text_has_about_the_published_headword_count() {
    let Ok(path) = std::env::var("WORDGRAPH_JOHNSON") else {
        return;
    };
    let entries = parse(Path::new(&path)).unwrap();
    assert!(
        (42_000..43_500).contains(&entries.len()),
        "{}",
        entries.len()
    );
}

#[test]
fn a_bracket_open_past_the_line_cap_is_dropped_to_its_line_and_a_stray_close_goes() {
    let long = format!("a [b{}c] d", "\nline".repeat(25));
    assert_eq!(
        strip_brackets(&long),
        format!("a {}c d", "\nline".repeat(25))
    );
    assert_eq!(strip_brackets("a ] b [c] d ]"), "a  b  d ");
}
