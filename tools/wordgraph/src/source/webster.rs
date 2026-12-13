use super::{Entry, Sense};
use anyhow::Context;
use std::ops::Range;
use std::path::Path;

/// Reads the Project Gutenberg plain text of Webster's Unabridged Dictionary (1913), ebook 29765.
pub fn parse(input: &Path) -> anyhow::Result<Vec<Entry>> {
    let text =
        std::fs::read_to_string(input).with_context(|| format!("reading {}", input.display()))?;
    Ok(parse_text(&text))
}

fn parse_text(text: &str) -> Vec<Entry> {
    let body = gutenberg_body(text);
    let lines: Vec<&str> = body.lines().collect();
    let mut starts = Vec::new();
    for i in 0..lines.len().saturating_sub(1) {
        if is_headword_line(lines[i]) && pronunciation_matches(lines[i], lines[i + 1]) {
            starts.push(i);
        }
    }
    starts.push(lines.len());
    starts
        .windows(2)
        .map(|w| {
            let headwords = split_headwords(lines[w[0]]);
            let (text, senses, hidden, unlinked) = definition_text(&lines[w[0] + 1..w[1]]);
            Entry {
                headwords,
                text,
                senses,
                hidden,
                unlinked,
            }
        })
        .collect()
}

fn gutenberg_body(text: &str) -> &str {
    let start = text
        .find("*** START OF")
        .and_then(|i| text[i..].find('\n').map(|j| i + j + 1))
        .unwrap_or(0);
    let end = text.find("*** END OF").unwrap_or(text.len());
    &text[start..end]
}

fn is_headword_line(line: &str) -> bool {
    let t = line.trim_end();
    !t.is_empty()
        && t.chars().any(char::is_alphabetic)
        && t.chars().all(|c| {
            (c.is_alphabetic() && !c.is_lowercase()) || matches!(c, ' ' | '-' | '\'' | ';' | '.')
        })
}

fn letters(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphabetic())
        .flat_map(char::to_lowercase)
        .collect()
}

fn pronunciation_matches(head: &str, next: &str) -> bool {
    let first = head.split([';', ' ']).next().unwrap_or("");
    let next_first = next.split([' ', ',', '(']).next().unwrap_or("");
    let a = letters(first);
    !a.is_empty() && a == letters(next_first)
}

fn split_headwords(line: &str) -> Vec<String> {
    line.split(';')
        .map(|h| h.trim().trim_end_matches('.').to_string())
        .filter(|h| !h.is_empty())
        .collect()
}

fn paragraphs<'a>(lines: &[&'a str]) -> Vec<Vec<&'a str>> {
    let mut out = Vec::new();
    let mut cur = Vec::new();
    for &l in lines {
        if l.trim().is_empty() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(l);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn is_sense_start(p: &str) -> bool {
    let digits = p.chars().take_while(char::is_ascii_digit).count();
    digits > 0 && p[digits..].starts_with(". ")
}

/// Marks the start of a sense in the text `clean` filters.
const MARK: char = '\u{1}';

/// Brackets a sub-sense letter such as the a of "(a)", which the display leaves out.
const LETTER: char = '\u{2}';

/// Marks the end of a quotation, which the text after it may credit to a source.
const QUOTE_END: char = '\u{3}';

/// Marks where a subject label such as "(Bot.)" was taken out.
const LABEL: char = '\u{4}';

type Parsed = (String, Vec<Sense>, Vec<Range<usize>>, Vec<Range<usize>>);

/// The cleaned definition and its senses, one per kept paragraph, without their list numbers.
fn definition_text(lines: &[&str]) -> Parsed {
    let paras = paragraphs(lines);
    let mut out = String::new();
    for p in paras.iter().skip(1) {
        let first = p[0].trim_start();
        let keep = first.starts_with("Defn:") || is_sense_start(first);
        if !keep {
            continue;
        }
        out.push(MARK);
        for l in p {
            if l.trim_start().starts_with("--") {
                break;
            }
            out.push_str(l);
            out.push(' ');
            if ends_sentence(l) {
                break;
            }
        }
    }
    if out.is_empty()
        && let Some(p) = paras.first()
    {
        let joined = p.join(" ");
        let after = match (joined.rfind(']'), joined.find("Etym:")) {
            (Some(i), _) => &joined[i + 1..],
            (None, Some(e)) => {
                let rest = joined[e + 5..].trim_start();
                match rest
                    .strip_prefix('(')
                    .and_then(|r| r.find(')').map(|j| &r[j + 1..]))
                {
                    Some(r) => r,
                    None => rest,
                }
            }
            (None, None) => joined.split_once(' ').map_or("", |(_, r)| r),
        };
        out.push(MARK);
        out.push_str(after);
    }
    split_senses(&clean(&out))
}

fn split_senses(marked: &str) -> Parsed {
    let mut text = String::with_capacity(marked.len());
    let mut starts = Vec::new();
    let mut quotes = Vec::new();
    let mut gaps = Vec::new();
    let mut hidden = Vec::new();
    let mut open = 0;
    for c in marked.chars() {
        match c {
            MARK => starts.push(text.len()),
            QUOTE_END => quotes.push(text.len()),
            LABEL => gaps.push(text.len()),
            LETTER if open == 0 => open = text.len() + 1,
            LETTER => {
                hidden.push(open - 1..text.len());
                open = 0;
            }
            _ => text.push(c),
        }
    }
    let ends: Vec<usize> = starts.iter().skip(1).copied().chain([text.len()]).collect();
    let mut senses: Vec<Sense> = starts
        .iter()
        .zip(&ends)
        .filter_map(|(&from, &to)| {
            let part = &text[from..to];
            let body = part.trim_start();
            let digits = body.chars().take_while(char::is_ascii_digit).count();
            let body = match body[digits..].strip_prefix(". ") {
                Some(rest) if digits > 0 => rest.trim_start(),
                _ => body,
            };
            let start = to - body.len();
            let end = start + body.trim_end().len();
            (end > start).then_some(Sense {
                range: start..end,
                ..Sense::default()
            })
        })
        .collect();
    let last = senses.len().saturating_sub(1);
    for (i, s) in senses.iter_mut().enumerate() {
        s.label = i < last && is_field_label(&text[s.range.clone()]);
    }
    let breaks = Breaks {
        senses: &starts,
        quotes: &quotes,
        gaps: &gaps,
    };
    let unlinked = unlinked_runs(&text, &breaks);
    (text, senses, hidden, unlinked)
}

/// Byte offsets in the text where a sentence cannot run on: a sense starts, a quotation was taken
/// out, or a label was. Each list is sorted.
struct Breaks<'a> {
    senses: &'a [usize],
    quotes: &'a [usize],
    gaps: &'a [usize],
}

impl Breaks<'_> {
    /// The first break after `at`, or the end of the text.
    fn next(&self, at: usize, end: usize) -> usize {
        [self.senses, self.quotes, self.gaps]
            .iter()
            .filter_map(|l| l.iter().copied().find(|&p| p > at))
            .min()
            .unwrap_or(end)
    }
}

/// The runs of `text` that abbreviate or credit a source and so name no word: a word closed by a
/// full stop that a lowercase word, a digit or an ampersand follows ("3d pers. sing. pres.",
/// "Fig. 3"), a lone lowercase letter, or a lone capital before another letter and a full stop ("U.S."),
/// and the capitalised name after a quotation ("Beau. & Fl.", "Sir W. Scott."). A full stop at a
/// break ends its sentence, so what follows the break says nothing about the word before it.
fn unlinked_runs(text: &str, breaks: &Breaks) -> Vec<Range<usize>> {
    let tokens: Vec<Range<usize>> = text
        .char_indices()
        .filter(|&(i, c)| c.is_alphabetic() && !text[..i].ends_with(char::is_alphabetic))
        .map(|(i, _)| {
            i..i + text[i..]
                .find(|c: char| !c.is_alphabetic())
                .unwrap_or(text.len() - i)
        })
        .collect();
    let mut runs: Vec<Range<usize>> = Vec::new();
    let mut next = 0;
    for (i, t) in tokens.iter().enumerate() {
        if i < next {
            continue;
        }
        let after_quote = breaks.quotes.iter().any(|&q| {
            q <= t.start
                && text[q..t.start].trim().is_empty()
                && i.checked_sub(1).is_none_or(|p| tokens[p].end <= q)
        });
        let longest = if after_quote {
            5
        } else if closes_sentence(text, t.start, breaks.senses) {
            1
        } else {
            0
        };
        if let Some(n) = credit(text, &tokens[i..], longest) {
            runs.push(t.start..tokens[i + n - 1].end);
            next = i + n;
            continue;
        }
        let limit = breaks.next(t.end, text.len());
        let after = text[t.end..limit].strip_prefix('.').map(str::trim_start);
        if after.is_some_and(|a| abbreviates(&text[t.clone()], a)) {
            runs.push(t.clone());
        }
    }
    runs
}

/// Whether `word`, closed by a full stop before `after`, is an abbreviation. A lone lowercase letter
/// is ("n.", "v. t."); a lone capital is only when another letter and a full stop follow ("U.S."),
/// since "vitamin C." ends a sentence.
fn abbreviates(word: &str, after: &str) -> bool {
    let mut next = after.chars();
    let first = next.next();
    let initial = first.is_some_and(char::is_alphabetic) && next.next() == Some('.');
    let lone = word.len() == 1 && !matches!(word, "a" | "i" | "A" | "I");
    let lower = word.starts_with(char::is_lowercase);
    first.is_some_and(|c| c.is_lowercase() || c.is_ascii_digit() || c == '&')
        || (lone && (lower || initial))
}

/// Whether the text before `at` ends a sentence of its own sense: a full stop after a word of three
/// letters or more, not after a sense number or an abbreviation, with no sense starting after it.
fn closes_sentence(text: &str, at: usize, senses: &[usize]) -> bool {
    let before = text[..at].trim_end();
    before.strip_suffix('.').is_some_and(|word| {
        word.chars().rev().take_while(|c| c.is_alphabetic()).count() >= 3
            && !senses.iter().any(|&s| s >= word.len() && s <= at)
    })
}

/// How many of `tokens` (at most `longest`) form the source credited after a quotation: capitalised names, linked by
/// spaces, full stops and ampersands, up to a full stop that closes a name of three letters or more.
fn credit(text: &str, tokens: &[Range<usize>], longest: usize) -> Option<usize> {
    for (n, t) in tokens.iter().take(longest).enumerate() {
        if !text[t.clone()].starts_with(char::is_uppercase) {
            return None;
        }
        if n > 0
            && !text[tokens[n - 1].end..t.start]
                .chars()
                .all(|c| matches!(c, ' ' | '.' | '&'))
        {
            return None;
        }
        let tail = text[t.end..].trim_start_matches(' ');
        let closed = match tail.strip_prefix('.') {
            Some(rest) => !rest.trim_start().starts_with('&'),
            None => tail.starts_with(|c: char| c.is_ascii_digit()),
        };
        let name = t.len() >= 3 || (n > 0 && text[tokens[n - 1].end..t.start].contains('&'));
        if name && closed {
            return Some(n + 1);
        }
    }
    None
}

/// A sense that is only a capitalised word or two, the field label of the sense after it.
fn is_field_label(sense: &str) -> bool {
    let words: Vec<&str> = sense.split_whitespace().collect();
    (1..=3).contains(&words.len())
        && words.iter().all(|w| {
            w.chars().all(char::is_alphabetic) && w.chars().next().is_some_and(char::is_uppercase)
        })
}

/// Whether a line closes the definition sentence; quotations and citations follow on later lines.
fn ends_sentence(line: &str) -> bool {
    let mut t = line.trim_end();
    while let Some(open) = t
        .strip_suffix(']')
        .and_then(|x| x.rfind('[').map(|i| &x[..i]))
    {
        t = open.trim_end();
    }
    t.ends_with('.') && !t.ends_with(" .")
}

/// Whether a parenthesised group is a subject label such as "(Mus.)" or "(Mar. Law)".
fn is_label(inner: &str) -> bool {
    inner.len() <= 24
        && inner.contains('.')
        && inner
            .split_whitespace()
            .all(|w| w.chars().next().is_some_and(char::is_uppercase))
}

/// Whether a parenthesised group after `before` is the lowercase letter that opens a sub-sense, as
/// in "(a)": it follows the start of the text, a sense mark, a colon, a semicolon or a full stop.
fn is_sub_sense_letter(before: &str, inner: &str) -> bool {
    let mut chars = inner.chars();
    chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && chars.next().is_none()
        && before
            .trim_end()
            .chars()
            .last()
            .is_none_or(|c| matches!(c, MARK | LETTER | QUOTE_END | LABEL | ':' | ';' | '.'))
}

/// Drops etymologies, usage labels, quotations, and the "Defn:" marker.
fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth_sq = 0u32;
    let mut in_quote = false;
    let mut prev = ' ';
    for c in s.chars() {
        if c == MARK {
            if depth_sq == 0 && !in_quote {
                out.push(c);
            }
            continue;
        }
        let opens = matches!(prev, ' ' | '(' | ';' | ',' | ':');
        prev = c;
        match c {
            '[' => depth_sq += 1,
            ']' => depth_sq = depth_sq.saturating_sub(1),
            '"' if depth_sq == 0 && (in_quote || opens) => {
                in_quote = !in_quote;
                if !in_quote {
                    out.push(QUOTE_END);
                }
            }
            _ if depth_sq == 0 && !in_quote => out.push(c),
            _ => {}
        }
    }
    let mut text = out.replace("Defn:", " ").replace("Etym:", " ");
    while let Some((a, b)) = text
        .find('(')
        .and_then(|a| text[a..].find(')').map(|b| (a, a + b)))
    {
        let inner = text[a + 1..b].to_string();
        let bare: String = inner
            .chars()
            .filter(|&c| !matches!(c, MARK | QUOTE_END | LABEL))
            .collect();
        let keep = if is_label(&bare) {
            format!(" {LABEL}")
        } else if is_sub_sense_letter(&text[..a], &inner) {
            format!(" {LETTER}{inner}{LETTER} ")
        } else {
            format!(" {inner} ")
        };
        text.replace_range(a..=b, &keep);
    }
    text
}

#[cfg(test)]
mod tests {
    #[test]
    fn plurals_and_numbers_in_parentheses_stay_whole() {
        let e = parse_text("WORD\nWord, n.\n\nDefn: Thing(s) of (1) kind, or a (b) one.\n");
        assert!(e[0].hidden.is_empty());
        assert!(e[0].text.contains("Thing s"));
        let e = parse_text("WORD\nWord, n.\n\n2. Of action: (a) To go.\n");
        assert_eq!(e[0].hidden.len(), 1);
        assert_eq!(&e[0].text[e[0].hidden[0].clone()], "a");
    }

    use super::*;

    const SAMPLE: &str = "*** START OF THE BOOK ***\nABACK\nA*back\", adv. Etym: [Pref. a- + back.]\n\n1. Toward the back or rear; backward. \"Therewith aback she started.\" Chaucer.\n\n2. Behind; in the rear.\n -- Taken aback, surprised.\n\nCOLOR; COLOUR\nCol\"or, n. Etym: [OF. color.]\n\nDefn: A property of light. [Obs.]\n\nNote: Not a definition.\n*** END OF THE BOOK ***\n";

    #[test]
    fn parses_entries_senses_and_variants() {
        let e = parse_text(SAMPLE);
        assert_eq!(e.len(), 2);
        assert_eq!(e[0].headwords, vec!["ABACK"]);
        assert!(e[0].text.contains("Toward the back or rear"));
        assert!(e[0].text.contains("Behind; in the rear."));
        assert!(!e[0].text.contains("Therewith"));
        assert!(!e[0].text.contains("surprised"));
        assert_eq!(e[1].headwords, vec!["COLOR", "COLOUR"]);
        assert!(e[1].text.contains("A property of light."));
        assert!(!e[1].text.contains("Obs"));
        assert!(!e[1].text.contains("Not a definition"));
    }

    #[test]
    fn splits_numbered_paragraphs_into_senses_without_their_numbers() {
        let e = parse_text(SAMPLE);
        let shown = |e: &Entry| -> Vec<String> {
            e.senses
                .iter()
                .map(|s| e.text[s.range.clone()].to_string())
                .collect()
        };
        assert_eq!(
            shown(&e[0]),
            [
                "Toward the back or rear; backward.  Chaucer.",
                "Behind; in the rear."
            ]
        );
        assert_eq!(shown(&e[1]), ["A property of light."]);
    }

    #[test]
    fn the_sense_marks_do_not_change_the_text() {
        let e = parse_text(SAMPLE);
        assert!(e.iter().all(|e| !e.text.contains('\u{1}')));
        for marked in [
            "\u{1}1. One (a) \u{1}2. Two (Mus.) b ",
            "\u{1}1. One (a \u{1}2. b) c [x \u{1}y] \"q \u{1}r\" s ",
            "\u{1}1. A (Mar. \u{1}Law) b ",
        ] {
            let plain = marked.replace(MARK, "");
            assert_eq!(
                split_senses(&clean(marked)).0,
                split_senses(&clean(&plain)).0
            );
        }
    }

    #[test]
    fn drops_unquoted_quotations_and_labels() {
        let e = parse_text(
            "ABANDON\nA*ban\"don, v.t.\n\n1. To cast or drive out; to reject. [Obs.]\nThat he might abandon them. Udall.\n\n2. (Mar. Law) To give up;\nto quit (as a claim).\nHope could not be abandoned. I. Taylor.\n",
        );
        assert!(e[0].text.contains("to reject"));
        assert!(e[0].text.contains("to quit"));
        assert!(e[0].text.contains("as a claim"));
        assert!(!e[0].text.contains("Udall"));
        assert!(!e[0].text.contains("Taylor"));
        assert!(!e[0].text.contains("Mar"));
    }

    #[test]
    fn falls_back_to_the_first_paragraph() {
        let e = parse_text("A PER SE\nA per se Etym: (L. per se), one preeminent; a nonesuch.\n");
        assert_eq!(e[0].headwords, vec!["A PER SE"]);
        assert!(e[0].text.contains("one preeminent"));
        assert!(!e[0].text.contains("per se"));
        assert!(!e[0].text.contains("L."));
    }

    #[test]
    fn reads_crlf_text_the_same() {
        let lf = parse_text(SAMPLE);
        let crlf = parse_text(&SAMPLE.replace('\n', "\r\n"));
        assert_eq!(lf.len(), crlf.len());
        for (a, b) in lf.iter().zip(&crlf) {
            assert_eq!(a.headwords, b.headwords);
            assert_eq!(
                a.text.split_whitespace().collect::<Vec<_>>(),
                b.text.split_whitespace().collect::<Vec<_>>()
            );
        }
    }

    #[test]
    fn quotations_open_after_punctuation_and_close() {
        let e =
            parse_text("SPAN\nSpan, n.\n\nDefn: A measure (\"a hand\"), \"or so\"; still kept.\n");
        assert!(!e[0].text.contains("hand"));
        assert!(!e[0].text.contains("or so"));
        assert!(e[0].text.contains("still kept"));
    }

    #[test]
    fn an_inch_mark_does_not_open_a_quotation() {
        let e =
            parse_text("SPAN\nSpan, n.\n\nDefn: A measure of 9\" or more; the reach of a hand.\n");
        assert!(e[0].text.contains("reach of a hand"));
    }

    fn unlinked(e: &Entry) -> Vec<&str> {
        e.unlinked.iter().map(|r| &e.text[r.clone()]).collect()
    }

    #[test]
    fn abbreviations_in_a_definition_name_no_word() {
        let e = parse_text(
            "DOST\nDost, 2d pers. sing. pres.\n\nDefn: 2d pers. sing. pres. of Do. Also n. a thing, p. p. of Run, imp. & p. p. Sung.\n",
        );
        assert_eq!(
            unlinked(&e[0]),
            ["pers", "sing", "pres", "n", "p", "p", "imp", "p", "p"]
        );
    }

    #[test]
    fn the_last_word_of_a_sentence_is_still_a_word() {
        let e = parse_text(
            "SPAN\nSpan, n.\n\n1. A measure of the hand. A thing.\n\n2. The reach of a hand.\n\n3. A bird, as a hen.\n",
        );
        assert!(unlinked(&e[0]).is_empty());
    }

    #[test]
    fn a_source_after_a_quotation_names_no_word() {
        let e = parse_text(
            "ABACK\nA*back\", adv.\n\n1. Toward the rear. \"Therewith she started.\" Sir W. Scott.\n\n2. Behind. \"In the rear.\" Beau. & Fl.\n\n3. Near. \"Close by.\" Bacon. See Pope.\n",
        );
        assert_eq!(unlinked(&e[0]), ["Sir W. Scott", "Beau. & Fl", "Bacon"]);
    }

    #[test]
    fn a_name_that_starts_a_sentence_is_not_a_source() {
        let e = parse_text("PAPAL\nPapal, a.\n\nDefn: Of the Pope. See Pope.\n");
        assert!(unlinked(&e[0]).is_empty());
    }

    #[test]
    fn an_abbreviation_or_a_source_adds_no_edge_to_a_word_it_spells() {
        let e = parse_text(
            "DOST\nDost, 2d pers. sing. pres.\n\nDefn: 2d pers. sing. pres. of Do. \"Dost thou?\" Bacon.\n\nPERS\nPers, a.\n\nDefn: Light blue.\n\nSING\nSing, v. i.\n\nDefn: To make music.\n\nBACON\nBacon, n.\n\nDefn: Cured meat.\n\nDO\nDo, v. t.\n\nDefn: To perform.\n",
        );
        let (g, _) = crate::graph::Graph::build(&e, &[], &crate::language::ENGLISH);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        let dost = id("dost") as u32;
        for w in ["pers", "sing", "bacon"] {
            assert!(!g.out(id(w)).contains(&dost), "{w}");
        }
        assert!(g.out(id("do")).contains(&dost));
    }

    #[test]
    fn a_word_closing_a_sense_is_not_an_abbreviation_of_the_next() {
        let e = parse_text(
            "SPAN\nSpan, n.\n\n1. A measure of the hand.\n\n2. as a bird.\n\n3. Of the hand. (Bot.) as a tree.\n",
        );
        assert!(unlinked(&e[0]).is_empty(), "{:?}", unlinked(&e[0]));
    }

    #[test]
    fn references_with_a_number_name_no_word() {
        let e = parse_text("SPAN\nSpan, n.\n\nDefn: See Fig. 3 and No. 5 of the plan.\n");
        assert_eq!(unlinked(&e[0]), ["Fig", "No"]);
    }

    #[test]
    fn a_letter_ends_a_sentence_unless_another_letter_follows() {
        let e = parse_text(
            "SPAN\nSpan, n.\n\nDefn: Vitamin C. Found in the letter B. Next, the U.S. army, e.g. a thing, n. Atlas.\n",
        );
        assert_eq!(unlinked(&e[0]), ["U", "S", "e", "g", "n"]);
    }

    #[test]
    fn a_quotation_before_a_sub_sense_letter_or_inside_a_label_changes_nothing() {
        let e = parse_text("WORD\nWord, n.\n\n2. Of action: \"q\" (a) To go.\n");
        assert_eq!(e[0].hidden.len(), 1);
        assert_eq!(&e[0].text[e[0].hidden[0].clone()], "a");
        let e = parse_text("WORD\nWord, n.\n\nDefn: A thing (\"q\" Mus.) here.\n");
        assert!(!e[0].text.contains("Mus"));
        assert!(e[0].text.contains("here"));
    }
}
