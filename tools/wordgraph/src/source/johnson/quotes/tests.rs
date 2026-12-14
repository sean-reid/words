use super::*;

fn authors_of(text: &str, n: usize) -> Vec<String> {
    (0..n).map(|_| text.to_string()).collect()
}

fn def(lines: &[&str], authors: &[&str]) -> String {
    let authors = authors.iter().map(|a| a.to_string()).collect();
    definition(lines, &authors).unwrap()
}

#[test]
fn an_initial_is_passed_over_whatever_its_width() {
    assert_eq!(initial("B. Johnson."), Some("Johnson."));
    assert_eq!(initial("\u{c9}. Johnson."), Some("Johnson."));
    assert_eq!(initial("\u{13a0}. Johnson."), Some("Johnson."));
    assert_eq!(initial("\u{c6}."), Some(""));
    assert_eq!(initial("Johnson."), None);
    assert_eq!(first_word("\u{c9}. Dryden."), "Dryden");
    assert_eq!(first_word("1 Cor. xii."), "Cor");
}

#[test]
fn an_author_is_learned_from_enough_citations_that_are_rarely_lower_case() {
    let mut text = authors_of("A thing. Locke.", MIN_CITATIONS);
    text.extend(authors_of("A thing. Rare.", MIN_CITATIONS - 1));
    text.extend(authors_of("A thing. Common.", MIN_CITATIONS));
    text.extend(authors_of("a common thing, and a common word", 20));
    let known = authors(&text);
    assert!(known.contains("Locke"));
    assert!(!known.contains("Rare"));
    assert!(!known.contains("Common"));
}

#[test]
fn a_number_more_than_two_past_the_last_is_text() {
    let known = HashSet::new();
    let senses = definitions(
        &["1. First.", "5. five more words follow.", "3. Third."],
        &known,
    );
    let shown: Vec<&str> = senses.iter().map(|(d, _)| d.as_str()).collect();
    assert_eq!(shown, ["First. 5. five more words follow.", "Third."]);
}

const LONG_A: &str = "Quote a runs on to the margin of the page and ends its sentence.";
const LONG_B: &str = "Quote b runs on to the margin of the page and ends its sentence.";

#[test]
fn a_quotation_of_questions_or_short_lines_is_left_out_of_the_definition() {
    assert_eq!(
        def(&["Def.", "Quote a?", "Quote b.", "Dryden."], &["Dryden"]),
        "Def."
    );
    assert_eq!(
        def(&["Def.", "Quote a.", "Quote b.", "Dryden."], &["Dryden"]),
        "Def."
    );
}

#[test]
fn a_quotation_of_two_full_lines_keeps_its_first_sentence_in_the_definition() {
    let lines = ["Def.", LONG_A, LONG_B, "Dryden."];
    assert_eq!(def(&lines, &["Dryden"]), format!("Def. {LONG_A}"));
    let lines = ["Def.", LONG_A, "Dryden."];
    assert_eq!(def(&lines, &["Dryden"]), "Def.");
}

#[test]
fn a_scripture_reference_led_by_a_number_closes_a_quotation() {
    let known = HashSet::new();
    let d = definition(&["Def.", "He sat down. 1 Sa. xxv. 3."], &known).unwrap();
    assert_eq!(d, "Def.");
}
