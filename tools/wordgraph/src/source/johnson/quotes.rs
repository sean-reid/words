//! Where a definition ends and the quotations under it begin.

use std::collections::{HashMap, HashSet};

/// The most a numbered sense may skip, when a number is lost to the transcription.
const MAX_SKIPPED_NUMBERS: u32 = 2;

/// The most words of an unknown author's citation.
const MAX_UNKNOWN_CITATION_WORDS: usize = 5;

/// A wrapped line this short or shorter is a line of verse.
const MARGIN_COLUMNS: usize = 50;

/// The most words a citation takes, an author and the title and place of a work.
const MAX_CITATION_WORDS: usize = 10;

/// A first word that ends a quotation's author this many times, more than twice as often as it
/// appears in lower case across the text, is an author.
pub(super) const MIN_CITATIONS: usize = 8;

const CONNECTORS: &[&str] = &[
    "of", "on", "the", "in", "and", "to", "no", "vol", "ver", "ch", "cant", "pref", "part", "st",
];

/// The number that opens a numbered sense line, when it is the next one or one past a number the
/// transcription lost.
fn sense_number(line: &str, expected: u32) -> Option<(u32, &str)> {
    let t = line.trim_start();
    let digits = t.chars().take_while(char::is_ascii_digit).count();
    let rest = t[digits..].strip_prefix(". ")?;
    let n: u32 = t[..digits].parse().ok()?;
    (expected..=expected + MAX_SKIPPED_NUMBERS)
        .contains(&n)
        .then_some((n, rest))
}

/// One definition per numbered sense, or the only one, each cut where its quotations begin. Text
/// before the first number is flagged as a lead for the senses after it.
pub(super) fn definitions(lines: &[&str], authors: &HashSet<String>) -> Vec<(String, bool)> {
    let mut groups: Vec<Vec<&str>> = vec![Vec::new()];
    let mut next = 1;
    for &line in lines {
        if let Some((n, rest)) = sense_number(line, next) {
            next = n + 1;
            groups.push(vec![rest]);
        } else if let Some(g) = groups.last_mut() {
            g.push(line);
        }
    }
    let numbered = groups.len() > 1;
    groups
        .iter()
        .enumerate()
        .filter_map(|(i, g)| definition(g, authors).map(|d| (d, numbered && i == 0)))
        .collect()
}

/// A line closes a sentence. A definition ends in a full stop, so a question or an exclamation
/// that closes a line belongs to a quotation.
fn ends_sentence(line: &str) -> bool {
    line.ends_with(['.', '?', '!'])
}

/// The lines before the first quotation, which is the run of lines up to the one that ends with its
/// author. The quotation starts after the last sentence that closes before that line.
fn definition(lines: &[&str], authors: &HashSet<String>) -> Option<String> {
    let lines: Vec<&str> = lines
        .iter()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();
    let cited = lines.iter().enumerate().find_map(|(k, l)| {
        let after_sentence = k > 0 && ends_sentence(lines[k - 1]);
        citation(l, authors, k > 0, after_sentence).map(|p| (k, p))
    });
    let text = match cited {
        None => lines.join(" "),
        Some((k, p)) => {
            let last = if p == 0 { k.saturating_sub(1) } else { k };
            let closes: Vec<usize> = (1..=last)
                .filter(|&j| lines[j - 1].ends_with('.'))
                .collect();
            let first = closes.first().copied();
            let latest = closes.last().copied();
            let quoted_from = match (first, latest) {
                (Some(f), Some(_)) if is_verse(&lines[f..k]) => Some(f),
                (_, latest) => latest,
            };
            match quoted_from {
                Some(j) => lines[..j].join(" "),
                None => {
                    let mut kept = lines[..k].to_vec();
                    kept.push(&lines[k][..p]);
                    kept.join(" ")
                }
            }
        }
    };
    let text = text.trim();
    text.chars()
        .any(char::is_alphabetic)
        .then(|| text.to_string())
}

/// Lines of verse run short, where the lines of a wrapped definition run to the margin.
fn is_verse(lines: &[&str]) -> bool {
    lines
        .iter()
        .filter(|l| l.chars().count() < MARGIN_COLUMNS)
        .count()
        >= 2
}

/// Where the author of a quotation starts in a line that ends with one: the first sentence start
/// from which the line is a known author's name and a title of a few words. Past a definition's
/// first line, a short run of capitalised words and numbers closing the line counts as well, for
/// an author who is named too seldom to be known. A citation that opens a line follows a sentence
/// that ended the line before.
fn citation(
    line: &str,
    authors: &HashSet<String>,
    past_first_line: bool,
    after_sentence: bool,
) -> Option<usize> {
    sentence_starts(line)?.find(|&p| {
        let tail = &line[p..];
        let words = tail.split_whitespace().count();
        let fits = p > 0 || after_sentence;
        let known =
            authors.contains(first_word(tail)) && words <= MAX_CITATION_WORDS && names_a_work(tail);
        let unknown = past_first_line
            && words <= MAX_UNKNOWN_CITATION_WORDS
            && !tail.starts_with("See ")
            && is_citation_shape(tail)
            && first_word(tail).chars().any(char::is_lowercase);
        fits && (known || unknown)
    })
}

/// Whether what follows an author's name is a work, an abbreviation or a place in one, and not
/// a sentence that happens to open with a name.
fn names_a_work(tail: &str) -> bool {
    let mut tokens = tail.split_whitespace();
    let name = tokens.next().unwrap_or("");
    let Some(next) = tokens.next() else {
        return true;
    };
    name.ends_with([',', '.'])
        || name.contains(['\'', '\u{2019}'])
        || next.starts_with(|c: char| c.is_uppercase() || c.is_ascii_digit() || c == '\u{a7}')
        || CONNECTORS.contains(&next)
}

/// The first word of `s`, passing over a leading number and initials as in "1 Cor." and
/// "B. Johnson". A run of nothing but initials gives the first one, as in "F. Q.".
fn first_word(s: &str) -> &str {
    let mut s = s.trim_start_matches(|c: char| c.is_ascii_digit() || c == ' ');
    let initials = s;
    while let Some(rest) = initial(s) {
        s = rest;
    }
    let word = word_end(s);
    if word.is_empty() {
        word_end(initials)
    } else {
        word
    }
}

fn word_end(s: &str) -> &str {
    let end = s.find(|c: char| !c.is_alphabetic()).unwrap_or(s.len());
    &s[..end]
}

fn initial(s: &str) -> Option<&str> {
    let mut c = s.chars();
    let letter = c.next().filter(|l| l.is_uppercase())?;
    (c.next() == Some('.')).then(|| s[letter.len_utf8() + 1..].trim_start())
}

/// The offsets in a line that ends with a full stop where the line or a sentence starts.
fn sentence_starts(line: &str) -> Option<impl Iterator<Item = usize> + '_> {
    line.ends_with('.').then(|| {
        std::iter::once(0)
            .chain(
                line.match_indices(['.', '?', '!'])
                    .filter(|(i, _)| line[i + 1..].starts_with(' '))
                    .map(|(i, _)| i + 2),
            )
            .filter(|&p| p < line.len())
    })
}

/// The first start from which the line's end reads as a citation, such as "Dryden." or
/// "Milton's Paradise Lost, b. iv."
fn author_start(line: &str) -> Option<usize> {
    sentence_starts(line)?.find(|&p| is_citation_shape(&line[p..]))
}

fn is_citation_shape(tail: &str) -> bool {
    let tokens: Vec<&str> = tail.split_whitespace().collect();
    tokens.len() <= MAX_CITATION_WORDS
        && tokens.first().is_some_and(|t| {
            t.starts_with(char::is_uppercase) || t.chars().all(|c| c.is_ascii_digit())
        })
        && tokens.iter().all(|t| {
            let w = t.trim_matches(|c: char| !c.is_alphanumeric() && c != '\u{a7}');
            let lower = w.to_lowercase();
            w.chars()
                .next()
                .is_some_and(|c| c.is_uppercase() || c.is_ascii_digit() || c == '\u{a7}')
                || CONNECTORS.contains(&w)
                || w.chars().count() == 1
                || (!lower.is_empty() && lower.chars().all(|c| "ivxlc".contains(c)))
        })
}

/// The words that end quotations as their authors, found from the text itself: a word that opens
/// the closing citation of many lines and is rarely written in lower case.
pub(super) fn authors(lines: &[String]) -> HashSet<String> {
    let mut cited: HashMap<&str, usize> = HashMap::new();
    let mut lower: HashMap<String, usize> = HashMap::new();
    for line in lines {
        let line = line.trim();
        if let Some(p) = author_start(line) {
            *cited.entry(first_word(&line[p..])).or_default() += 1;
        }
        for w in line.split(|c: char| !c.is_alphabetic()) {
            if !w.is_empty() && w.chars().all(char::is_lowercase) {
                *lower.entry(w.to_string()).or_default() += 1;
            }
        }
    }
    cited
        .into_iter()
        .filter(|(w, n)| {
            *n >= MIN_CITATIONS
                && *n > 2 * lower.get(&w.to_lowercase()).copied().unwrap_or(0)
                && (w.chars().count() == 1 || w.chars().any(char::is_lowercase))
        })
        .map(|(w, _)| w.to_string())
        .collect()
}

#[cfg(test)]
mod tests;
