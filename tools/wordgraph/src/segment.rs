use crate::language::Unit;
use crate::lemma::Token;
use std::collections::HashSet;
use unicode_segmentation::UnicodeSegmentation;

const BREAKS: &[char] = &['.', '!', '?', ';', ':', '\n', '。', '！', '？', '；', '：'];

/// The longest unit run a headword may have; a longer headword is never matched.
const CAP: usize = 16;

/// Dictionary-based longest-match segmentation for text a dictionary's own words are cut from.
/// A unit is a character (a run of letters outside Han and kana counts as one) or a whitespace-separated word, and
/// a match is the longest run of adjacent units that is a headword.
pub struct Segmenter {
    unit: Unit,
    cased: bool,
    /// Every headword and every proper prefix of one, by whole units.
    reach: HashSet<String>,
    max_units: usize,
}

struct Span {
    start: usize,
    end: usize,
    /// The unit follows the one before it with nothing but the unit's joiner between them.
    joined: bool,
    /// A sentence break sits between this unit and the one before.
    breaks: bool,
}

/// Han characters and kana, which a headword may cut between; any other letter joins its neighbours.
fn is_ideographic(c: char) -> bool {
    matches!(c,
        '\u{3040}'..='\u{30FF}' | '\u{31F0}'..='\u{31FF}' | '\u{3400}'..='\u{4DBF}'
        | '\u{4E00}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{FF66}'..='\u{FF9F}'
        | '\u{20000}'..='\u{3FFFF}' | '々' | '〆' | '〇')
}

impl Segmenter {
    pub fn new<'a>(keys: impl Iterator<Item = &'a str>, unit: Unit, cased: bool) -> Self {
        let mut s = Segmenter {
            unit,
            cased,
            reach: HashSet::new(),
            max_units: 1,
        };
        for k in keys {
            s.add(k);
        }
        s
    }

    pub fn add(&mut self, key: &str) {
        let key = self.fold(key);
        let units = self.units(&key);
        if units.is_empty() || units.iter().skip(1).any(|u| !u.joined) {
            return;
        }
        for i in 1..=units.len().min(CAP) {
            self.reach
                .insert(key[units[0].start..units[i - 1].end].to_string());
        }
        self.max_units = self.max_units.max(units.len().min(CAP));
    }

    fn fold<'a>(&self, s: &'a str) -> std::borrow::Cow<'a, str> {
        if self.cased {
            s.to_lowercase().into()
        } else {
            s.into()
        }
    }

    fn units(&self, text: &str) -> Vec<Span> {
        let mut out: Vec<Span> = Vec::new();
        let mut prev_end = 0;
        let mut fresh = true;
        let mut push = |s: usize, e: usize, out: &mut Vec<Span>| {
            let gap = &text[prev_end..s];
            let breaks = gap.contains(BREAKS);
            let joined = !fresh && !breaks && gap == self.unit.joiner();
            out.push(Span {
                start: s,
                end: e,
                joined,
                breaks: breaks || fresh,
            });
            prev_end = e;
            fresh = false;
        };
        match self.unit {
            Unit::Char => {
                let mut chars = text.char_indices().peekable();
                while let Some((s, c)) = chars.next() {
                    if !c.is_alphabetic() {
                        continue;
                    }
                    let mut e = s + c.len_utf8();
                    if !is_ideographic(c) {
                        while let Some(&(i, n)) = chars.peek() {
                            if !n.is_alphabetic() || is_ideographic(n) {
                                break;
                            }
                            e = i + n.len_utf8();
                            chars.next();
                        }
                    }
                    push(s, e, &mut out);
                }
            }
            Unit::Syllable => {
                for (s, w) in text.split_word_bound_indices() {
                    if w.chars().any(char::is_alphanumeric) {
                        push(s, s + w.len(), &mut out);
                    }
                }
            }
        }
        out
    }

    /// The longest-match tokens of `text`. A unit that starts no headword is a token of its own.
    pub fn tokens<'t>(&self, text: &'t str, is_word: impl Fn(&str) -> bool) -> Vec<Token<'t>> {
        let units = self.units(text);
        let mut out = Vec::new();
        let mut i = 0;
        while i < units.len() {
            let mut best = 1;
            let mut j = i;
            while j < units.len() && j - i < self.max_units && (j == i || units[j].joined) {
                let key = self.fold(&text[units[i].start..units[j].end]);
                if !self.reach.contains(key.as_ref()) {
                    break;
                }
                if is_word(&key) {
                    best = j - i + 1;
                }
                j += 1;
            }
            let (s, e) = (units[i].start, units[i + best - 1].end);
            out.push(Token {
                word: &text[s..e],
                starts_sentence: units[i].breaks,
                span: (s, e),
            });
            i += best;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seg(words: &[&str], unit: Unit, cased: bool) -> (Segmenter, HashSet<String>) {
        let set: HashSet<String> = words.iter().map(|w| w.to_string()).collect();
        (Segmenter::new(words.iter().copied(), unit, cased), set)
    }

    fn cut<'a>(s: &(Segmenter, HashSet<String>), text: &'a str) -> Vec<&'a str> {
        s.0.tokens(text, |w| s.1.contains(w))
            .iter()
            .map(|t| t.word)
            .collect()
    }

    #[test]
    fn the_longest_headword_wins_over_its_prefixes() {
        let s = seg(&["日", "日本", "日本語", "語"], Unit::Char, false);
        assert_eq!(cut(&s, "日本語"), ["日本語"]);
        assert_eq!(cut(&s, "日本人語"), ["日本", "人", "語"]);
    }

    #[test]
    fn a_prefix_that_is_not_a_headword_falls_back_to_the_last_match() {
        let s = seg(&["日本", "日本語学校"], Unit::Char, false);
        assert_eq!(cut(&s, "日本語"), ["日本", "語"]);
        assert_eq!(cut(&s, "日本語学校"), ["日本語学校"]);
    }

    #[test]
    fn characters_without_a_headword_are_single_tokens() {
        let s = seg(&["日本"], Unit::Char, false);
        assert_eq!(cut(&s, "鬱日本"), ["鬱", "日本"]);
    }

    #[test]
    fn punctuation_and_line_ends_stop_a_match() {
        let s = seg(&["日本"], Unit::Char, false);
        assert_eq!(cut(&s, "日、本\n日本。日本"), ["日", "本", "日本", "日本"]);
    }

    #[test]
    fn a_run_of_other_letters_is_one_unit() {
        let s = seg(&["DNA", "DNA検査"], Unit::Char, false);
        assert_eq!(cut(&s, "DNA検査とDNAx ā"), ["DNA検査", "と", "DNAx", "ā"]);
    }

    #[test]
    fn syllables_match_multi_syllable_headwords_first() {
        let s = seg(&["xin", "chào", "xin chào", "bạn"], Unit::Syllable, true);
        assert_eq!(cut(&s, "Xin chào bạn"), ["Xin chào", "bạn"]);
        assert_eq!(cut(&s, "chào xin  chào"), ["chào", "xin", "chào"]);
        assert_eq!(cut(&s, "xin, chào"), ["xin", "chào"]);
    }

    #[test]
    fn spans_cover_the_whole_match_and_sentences_restart() {
        let s = seg(&["xin chào", "bạn"], Unit::Syllable, false);
        let text = "bạn. xin chào bạn";
        let t = s.0.tokens(text, |w| s.1.contains(w));
        let got: Vec<_> = t.iter().map(|t| (t.span, t.starts_sentence)).collect();
        assert_eq!(got, [((0, 5), true), ((7, 16), true), ((17, 22), false)]);
        assert_eq!(&text[7..16], "xin chào");
    }

    #[test]
    fn a_character_beyond_the_bmp_is_one_unit_with_byte_spans() {
        let s = seg(&["𠀋𠀌", "𠀋"], Unit::Char, false);
        let text = "a𠀋𠀌𠀋";
        let t = s.0.tokens(text, |w| s.1.contains(w));
        let got: Vec<_> = t.iter().map(|t| (t.word, t.span)).collect();
        assert_eq!(got, [("a", (0, 1)), ("𠀋𠀌", (1, 9)), ("𠀋", (9, 13))]);
    }

    #[test]
    fn a_headword_longer_than_the_cap_is_never_matched() {
        let long = "あ".repeat(CAP + 4);
        let s = seg(&[&long, "あああ"], Unit::Char, false);
        let text = "あ".repeat(CAP + 4);
        let words: Vec<_> = cut(&s, &text);
        assert_eq!(words.iter().filter(|w| **w == long).count(), 0);
        assert_eq!(words.iter().map(|w| w.chars().count()).max(), Some(3));
        let fits = "い".repeat(CAP);
        let s = seg(&[&fits], Unit::Char, false);
        assert_eq!(cut(&s, &fits), [fits.as_str()]);
    }
}
