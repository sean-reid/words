use crate::language::{Language, Table, Tokenizer};
use crate::segment::Segmenter;
use crate::source::wordnet;
use std::collections::HashMap;

const IRREGULAR: &[(&str, &str)] = &[
    ("being", "be"),
    ("having", "have"),
    ("does", "do"),
    ("women", "woman"),
    ("an", "a"),
];

const SUFFIXES: &[(&str, &str)] = &[
    ("ies", "y"),
    ("ied", "y"),
    ("ier", "y"),
    ("iest", "y"),
    ("ves", "f"),
    ("ves", "fe"),
    ("ses", "s"),
    ("xes", "x"),
    ("zes", "z"),
    ("ches", "ch"),
    ("shes", "sh"),
    ("men", "man"),
    ("ing", "e"),
    ("ing", ""),
    ("ed", "e"),
    ("ed", ""),
    ("est", "e"),
    ("est", ""),
    ("er", "e"),
    ("er", ""),
    ("es", "e"),
    ("es", ""),
    ("s", ""),
    ("ily", "y"),
    ("ly", ""),
    ("ly", "le"),
];

pub struct Lemmatizer<'a> {
    lang: &'a Language,
    index: &'a HashMap<String, u32>,
    forms: HashMap<String, Vec<String>>,
    usage: Vec<u32>,
    segmenter: Option<Segmenter>,
}

impl<'a> Lemmatizer<'a> {
    pub fn new(index: &'a HashMap<String, u32>, lang: &'a Language) -> Self {
        let n = index.values().map(|&i| i as usize + 1).max().unwrap_or(0);
        let mut lem = Self {
            lang,
            index,
            forms: HashMap::new(),
            usage: vec![0; n],
            segmenter: match lang.tokenizer {
                Tokenizer::Segment(unit) => Some(Segmenter::new(
                    index.keys().map(String::as_str),
                    unit,
                    lang.cased,
                )),
                _ => None,
            },
        };
        if lang.has(Table::WordnetExceptions) {
            for (form, base) in wordnet::exceptions() {
                lem.add_form(form, base);
            }
        }
        if lang.has(Table::EnglishRules) {
            for &(form, base) in IRREGULAR {
                lem.add_form(form, base);
            }
        }
        lem
    }

    /// Adds (form, base) pairs, such as the form-of links a dictionary lists for its own inflections.
    pub fn with_forms(mut self, pairs: &[(String, String)]) -> Self {
        for (form, base) in pairs {
            self.add_form(form, base);
        }
        self
    }

    fn headword(&self, base: &str) -> Option<u32> {
        self.index
            .get(base)
            .or_else(|| self.index.get(&base.to_lowercase()))
            .copied()
    }

    /// The form is listed for a base that is a node, so it reads as a word.
    fn resolving_form(&self, key: &str) -> bool {
        self.forms
            .get(key)
            .is_some_and(|bases| bases.iter().any(|b| self.headword(b).is_some()))
    }

    fn add_form(&mut self, form: &str, base: &str) {
        if self.segmenter.is_some()
            && self.headword(base).is_some()
            && let Some(seg) = &mut self.segmenter
        {
            seg.add(form);
        }
        let bases = self.forms.entry(form.to_lowercase()).or_default();
        if !bases.iter().any(|b| b == base) {
            bases.push(base.to_string());
        }
    }

    /// Among candidate ids, the most used; the first wins ties.
    fn most_used(&self, ids: impl Iterator<Item = u32>) -> Option<u32> {
        let mut best: Option<u32> = None;
        for id in ids {
            if best.is_none_or(|b| self.usage[id as usize] > self.usage[b as usize]) {
                best = Some(id);
            }
        }
        best
    }

    /// Breaks ties between candidate base forms by how often each appears verbatim in `texts`.
    pub fn with_usage<'t>(mut self, texts: impl Iterator<Item = &'t str>) -> Self {
        for t in texts {
            for tok in self.tokens(t) {
                if let Some(id) = self.exact(&tok) {
                    self.usage[id as usize] += 1;
                }
            }
        }
        self
    }

    pub fn tokens<'t>(&self, text: &'t str) -> Vec<Token<'t>> {
        match self.lang.tokenizer {
            Tokenizer::English => tokens(text, |w| self.index.contains_key(w)),
            Tokenizer::Words => crate::tokenize::words(text, self.lang.elisions),
            Tokenizer::Chars => crate::tokenize::chars(text),
            Tokenizer::Segment(_) => self.segmenter.as_ref().map_or_else(Vec::new, |s| {
                s.tokens(text, |w| {
                    self.index.contains_key(w) || self.resolving_form(w)
                })
            }),
        }
    }

    /// The headword spelled exactly like the token. A capitalised token mid-sentence prefers
    /// the capitalised headword; anywhere else it is read in lowercase.
    fn exact(&self, token: &Token) -> Option<u32> {
        if self.lang.cased
            && token.is_capitalised()
            && token.word != "I"
            && !token.starts_sentence
            && let Some(&id) = self.index.get(token.word)
        {
            return Some(id);
        }
        self.index.get(&token.word.to_lowercase()).copied()
    }

    /// Resolves a token to a headword id: the token itself, an irregular form, then suffix rules.
    pub fn resolve(&self, token: &Token) -> Option<u32> {
        if let Some(id) = self.exact(token) {
            return Some(id);
        }
        let token = token.word.to_lowercase();
        let token = token.as_str();
        if let Some(bases) = self.forms.get(token) {
            let headwords = bases.iter().filter_map(|b| self.headword(b));
            if let Some(id) = self.most_used(headwords) {
                return Some(id);
            }
        }
        if self.lang.has(Table::Esperanto) {
            return self.esperanto(token, crate::esperanto::Stage::Affixes);
        }
        if !self.lang.has(Table::EnglishRules) {
            return None;
        }
        let mut candidates = Vec::new();
        for (suffix, repl) in SUFFIXES {
            let Some(stem) = token.strip_suffix(suffix) else {
                continue;
            };
            if stem.chars().count() < 2 {
                continue;
            }
            if let Some(&id) = self.index.get(&format!("{stem}{repl}")) {
                candidates.push(id);
            }
            if repl.is_empty()
                && let Some(undoubled) = undouble(stem)
                && let Some(&id) = self.index.get(undoubled)
            {
                candidates.push(id);
            }
        }
        self.most_used(candidates.into_iter())
    }
}

impl Lemmatizer<'_> {
    /// The headword an Esperanto word reduces to, trying each stage in order up to `last`.
    pub fn esperanto(&self, word: &str, last: crate::esperanto::Stage) -> Option<u32> {
        crate::esperanto::STAGES
            .iter()
            .take_while(|&&s| s <= last)
            .find_map(|&stage| {
                crate::esperanto::candidates(word, stage)
                    .iter()
                    .find_map(|group| {
                        let ids = group.iter().filter_map(|c| self.index.get(c).copied());
                        self.most_used(ids)
                    })
            })
    }
}

fn undouble(stem: &str) -> Option<&str> {
    let b = stem.as_bytes();
    let n = b.len();
    (n >= 3 && b[n - 1] == b[n - 2] && !b"aeiou".contains(&b[n - 1])).then(|| &stem[..n - 1])
}

/// A word of definition text with its original case.
pub struct Token<'a> {
    pub word: &'a str,
    /// The word opens the text, a line, or a sentence.
    pub starts_sentence: bool,
    /// Byte range of the text the token was read from.
    pub span: (usize, usize),
}

impl Token<'_> {
    pub fn is_capitalised(&self) -> bool {
        self.word.chars().next().is_some_and(char::is_uppercase)
    }
}

const CLITICS: &[&str] = &["s", "t", "d", "m", "ll", "re", "ve"];

/// The base of an n't contraction from the stem before it; None drops the word.
fn negated(stem: &str) -> Option<&str> {
    match stem.to_lowercase().as_str() {
        "don" => Some("do"),
        "won" => Some("will"),
        "can" => Some("can"),
        "shan" => Some("shall"),
        "ain" => None,
        _ => stem.strip_suffix(['n', 'N']).filter(|b| !b.is_empty()),
    }
}

/// Splits definition text into alphabetic tokens that keep their case; hyphens and apostrophes
/// separate. Pieces that are not words are dropped: a run glued to digits (NH3, 19th), a run led
/// by a hyphen that follows no letter (-yl), and an apostrophe clitic ('s, 'd, 're). An n't
/// contraction becomes its base (don't gives do). A period after a single letter, or after a
/// short run that `is_word` rejects (Obs., St.), does not end a sentence.
pub fn tokens<'a>(text: &'a str, is_word: impl Fn(&str) -> bool) -> Vec<Token<'a>> {
    let mut out: Vec<Token<'a>> = Vec::new();
    let mut starts_sentence = true;
    let mut gap_from = 0;
    let mut prev_kept = false;
    let mut prev_abbrev = false;
    let mut chars = text.char_indices().peekable();
    while let Some((s, c)) = chars.next() {
        if !c.is_alphanumeric() {
            continue;
        }
        let mut e = s + c.len_utf8();
        while let Some(&(i, c)) = chars.peek() {
            if !c.is_alphanumeric() {
                break;
            }
            e = i + c.len_utf8();
            chars.next();
        }
        let gap = &text[gap_from..s];
        let abbrev_dot = prev_abbrev && gap.starts_with('.') && gap.matches('.').count() == 1;
        if gap.contains(['!', '?', ';', ':', '\n']) || gap.contains('.') && !abbrev_dot {
            starts_sentence = true;
        }
        let word = &text[s..e];
        let apostrophe = (gap == "'" || gap == "\u{2019}") && gap_from > 0;
        let lower = word.to_lowercase();
        let negation = apostrophe && lower == "t" && prev_kept;
        let drop = !word.chars().all(char::is_alphabetic)
            || hyphen_led(text, s)
            || apostrophe && CLITICS.contains(&lower.as_str());
        gap_from = e;
        prev_kept = !drop;
        let letters = word.chars().count();
        prev_abbrev = !drop && (letters == 1 || letters <= 4 && !is_word(&lower));
        if negation && let Some(prev) = out.last_mut() {
            match negated(prev.word) {
                Some(base) => {
                    prev.word = base;
                    prev.span.1 = e;
                }
                None => {
                    out.pop();
                }
            }
        } else if !drop {
            out.push(Token {
                word,
                starts_sentence,
                span: (s, e),
            });
        }
        starts_sentence = false;
    }
    out
}

/// The run at `start` follows a hyphen that is not joined to a letter before it.
fn hyphen_led(text: &str, start: usize) -> bool {
    let mut before = text[..start].chars().rev();
    before.next() == Some('-')
        && before
            .next()
            .is_none_or(|c| !c.is_alphanumeric() && c != '-')
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::ENGLISH;

    fn idx(words: &[&str]) -> HashMap<String, u32> {
        words
            .iter()
            .enumerate()
            .map(|(i, w)| (w.to_string(), i as u32))
            .collect()
    }

    #[test]
    fn resolves_inflections_to_headwords() {
        let words = [
            "run", "stop", "make", "berry", "wolf", "box", "child", "be", "quick", "wing", "wings",
        ];
        let index = idx(&words);
        let l = Lemmatizer::new(&index, &ENGLISH);
        let get = |t: &str| {
            l.resolve(&Token {
                word: t,
                starts_sentence: false,
                span: (0, 0),
            })
            .map(|i| words[i as usize])
        };
        assert_eq!(get("running"), Some("run"));
        assert_eq!(get("stopped"), Some("stop"));
        assert_eq!(get("making"), Some("make"));
        assert_eq!(get("berries"), Some("berry"));
        assert_eq!(get("wolves"), Some("wolf"));
        assert_eq!(get("boxes"), Some("box"));
        assert_eq!(get("children"), Some("child"));
        assert_eq!(get("were"), Some("be"));
        assert_eq!(get("quickly"), Some("quick"));
        assert_eq!(get("wings"), Some("wings"));
        assert_eq!(get("zzzs"), None);
    }

    fn word(l: &Lemmatizer, t: &str) -> Option<u32> {
        l.resolve(&Token {
            word: t,
            starts_sentence: false,
            span: (0, 0),
        })
    }

    #[test]
    fn exception_lists_pick_the_base_that_is_a_headword() {
        let words = ["axis", "leave", "leaf", "lie"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index, &ENGLISH);
        assert_eq!(word(&l, "axes"), Some(0));
        assert_eq!(word(&l, "lay"), Some(3));
        assert_eq!(word(&l, "leaves"), Some(2));
    }

    #[test]
    fn exception_lists_break_ties_by_usage() {
        let words = ["leave", "leaf"];
        let index = idx(&words);
        let l =
            Lemmatizer::new(&index, &ENGLISH).with_usage(["leaf leaf green", "leave"].into_iter());
        assert_eq!(word(&l, "leaves"), Some(1));
    }

    #[test]
    fn exception_lists_beat_suffix_rules() {
        let words = ["mouse", "mic"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index, &ENGLISH);
        assert_eq!(word(&l, "mice"), Some(0));
    }

    #[test]
    fn form_pairs_resolve_forms_that_are_not_headwords() {
        let words = ["dog", "color", "american"];
        let index = idx(&words);
        let pairs = [
            ("dogs", "dog"),
            ("colour", "color"),
            ("Americans", "American"),
        ]
        .map(|(f, b)| (f.to_string(), b.to_string()));
        let plain = Lemmatizer::new(&index, &ENGLISH);
        assert_eq!(word(&plain, "colour"), None);
        let l = Lemmatizer::new(&index, &ENGLISH).with_forms(&pairs);
        assert_eq!(word(&l, "colour"), Some(1));
        assert_eq!(word(&l, "dogs"), Some(0));
        assert_eq!(word(&l, "Americans"), Some(2));
    }

    #[test]
    fn prefers_the_more_used_base_form() {
        let words = ["call", "calle"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index, &ENGLISH)
            .with_usage(["to call, call out", "calle"].into_iter());
        let called = Token {
            word: "called",
            starts_sentence: false,
            span: (0, 0),
        };
        assert_eq!(l.resolve(&called).map(|i| words[i as usize]), Some("call"));
    }

    #[test]
    fn tokenizes_on_non_letters() {
        let t: Vec<_> = tokens("A-hunting, they're (Obs.) preëminent", |_| true)
            .iter()
            .map(|t| t.word)
            .collect();
        assert_eq!(t, ["A", "hunting", "they", "Obs", "preëminent"]);
    }

    fn words(text: &str) -> Vec<&str> {
        tokens(text, |_| true).iter().map(|t| t.word).collect()
    }

    #[test]
    fn drops_runs_glued_to_digits() {
        assert_eq!(
            words("the 19th century; NH3 and H2O, 3d art, cast 2x"),
            ["the", "century", "and", "art", "cast"]
        );
    }

    #[test]
    fn drops_hyphen_led_suffix_mentions() {
        assert_eq!(
            words("the suffix -yl, (-ness) or --ish; well-known, a-hunting, - dash"),
            [
                "the", "suffix", "or", "ish", "well", "known", "a", "hunting", "dash"
            ]
        );
    }

    #[test]
    fn drops_apostrophe_clitics_but_keeps_the_stem() {
        assert_eq!(
            words("the Lord's table, 'tis, she'll, o'clock, we've, I'm"),
            [
                "the", "Lord", "table", "tis", "she", "o", "clock", "we", "I"
            ]
        );
    }

    #[test]
    fn maps_n_t_contractions_to_their_base() {
        let cases = [
            ("don't", "do"),
            ("won't", "will"),
            ("can't", "can"),
            ("shan't", "shall"),
            ("isn't", "is"),
            ("doesn't", "does"),
            ("wasn't", "was"),
            ("couldn't", "could"),
        ];
        for (text, base) in cases {
            assert_eq!(
                words(&format!("it {text} go")),
                ["it", base, "go"],
                "{text}"
            );
        }
        assert_eq!(words("it ain't so"), ["it", "so"]);
        assert_eq!(words("Don't go"), ["do", "go"]);
    }

    #[test]
    fn marks_sentence_and_line_starts() {
        let t = tokens("A dog. Barks loudly; Polish\nsong: Old one", |_| true);
        let starts: Vec<_> = t.iter().map(|t| (t.word, t.starts_sentence)).collect();
        assert_eq!(
            starts,
            [
                ("A", true),
                ("dog", false),
                ("Barks", true),
                ("loudly", false),
                ("Polish", true),
                ("song", true),
                ("Old", true),
                ("one", false),
            ]
        );
    }

    fn starts(text: &str, known: &[&str]) -> Vec<(String, bool)> {
        tokens(text, |w| known.contains(&w))
            .iter()
            .map(|t| (t.word.to_string(), t.starts_sentence))
            .collect()
    }

    #[test]
    fn an_abbreviation_period_does_not_start_a_sentence() {
        let start_of = |text: &str, w: &str| {
            starts(text, &["dog", "bark"])
                .into_iter()
                .find(|(x, _)| x == w)
                .unwrap()
                .1
        };
        assert!(!start_of("as in e.g. Polish", "Polish"));
        assert!(!start_of("an old term (Obs.) Polish", "Polish"));
        assert!(!start_of("the city of St. Louis", "Louis"));
        assert!(!start_of("by Mr. Smith", "Smith"));
        assert!(start_of("a dog. Polish", "Polish"));
        assert!(start_of("a bark. Polish", "Polish"));
        assert!(start_of("see 19th. Polish", "Polish"));
        assert!(start_of("it ended... Polish", "Polish"));
    }

    #[test]
    fn a_parenthesised_capital_is_mid_sentence() {
        let t = starts("the (Polish) poet", &[]);
        assert_eq!(t[1], ("Polish".to_string(), false));
    }

    #[test]
    fn i_resolves_to_the_pronoun_not_a_capital_letter_node() {
        let words = ["I", "i", "Roman"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index, &ENGLISH);
        assert_eq!(word(&l, "I"), Some(1));
        assert_eq!(word(&l, "Roman"), Some(2));
        let no_pronoun = ["I"];
        let index = idx(&no_pronoun);
        let l = Lemmatizer::new(&index, &ENGLISH);
        assert_eq!(word(&l, "I"), None);
    }

    #[test]
    fn capitalised_token_prefers_the_capitalised_headword_mid_sentence() {
        let words = ["Polish", "polish", "Dogs"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index, &ENGLISH);
        let get = |w: &str, start: bool| {
            l.resolve(&Token {
                word: w,
                starts_sentence: start,
                span: (0, 0),
            })
            .map(|i| words[i as usize])
        };
        assert_eq!(get("Polish", false), Some("Polish"));
        assert_eq!(get("Polish", true), Some("polish"));
        assert_eq!(get("polish", false), Some("polish"));
        assert_eq!(get("French", false), None);
    }
}
