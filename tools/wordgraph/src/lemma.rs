use std::collections::HashMap;

const IRREGULAR: &[(&str, &str)] = &[
    ("am", "be"),
    ("is", "be"),
    ("are", "be"),
    ("was", "be"),
    ("were", "be"),
    ("been", "be"),
    ("being", "be"),
    ("has", "have"),
    ("had", "have"),
    ("having", "have"),
    ("did", "do"),
    ("does", "do"),
    ("done", "do"),
    ("went", "go"),
    ("gone", "go"),
    ("made", "make"),
    ("said", "say"),
    ("took", "take"),
    ("taken", "take"),
    ("gave", "give"),
    ("given", "give"),
    ("came", "come"),
    ("saw", "see"),
    ("seen", "see"),
    ("knew", "know"),
    ("known", "know"),
    ("got", "get"),
    ("gotten", "get"),
    ("thought", "think"),
    ("brought", "bring"),
    ("bought", "buy"),
    ("found", "find"),
    ("told", "tell"),
    ("felt", "feel"),
    ("kept", "keep"),
    ("held", "hold"),
    ("stood", "stand"),
    ("wrote", "write"),
    ("written", "write"),
    ("spoke", "speak"),
    ("spoken", "speak"),
    ("broke", "break"),
    ("broken", "break"),
    ("chose", "choose"),
    ("chosen", "choose"),
    ("ate", "eat"),
    ("eaten", "eat"),
    ("fell", "fall"),
    ("fallen", "fall"),
    ("began", "begin"),
    ("begun", "begin"),
    ("ran", "run"),
    ("grew", "grow"),
    ("grown", "grow"),
    ("threw", "throw"),
    ("thrown", "throw"),
    ("drew", "draw"),
    ("drawn", "draw"),
    ("flew", "fly"),
    ("flown", "fly"),
    ("wore", "wear"),
    ("worn", "wear"),
    ("men", "man"),
    ("women", "woman"),
    ("children", "child"),
    ("mice", "mouse"),
    ("feet", "foot"),
    ("teeth", "tooth"),
    ("geese", "goose"),
    ("oxen", "ox"),
    ("better", "good"),
    ("best", "good"),
    ("worse", "bad"),
    ("worst", "bad"),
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
    index: &'a HashMap<String, u32>,
    irregular: HashMap<&'static str, &'static str>,
    usage: Vec<u32>,
}

impl<'a> Lemmatizer<'a> {
    pub fn new(index: &'a HashMap<String, u32>) -> Self {
        let n = index.values().map(|&i| i as usize + 1).max().unwrap_or(0);
        Self {
            index,
            irregular: IRREGULAR.iter().copied().collect(),
            usage: vec![0; n],
        }
    }

    /// Breaks ties between candidate base forms by how often each appears verbatim in `texts`.
    pub fn with_usage<'t>(mut self, texts: impl Iterator<Item = &'t str>) -> Self {
        for t in texts {
            for tok in tokens(t) {
                if let Some(id) = self.exact(&tok) {
                    self.usage[id as usize] += 1;
                }
            }
        }
        self
    }

    /// The headword spelled exactly like the token. A capitalised token mid-sentence prefers
    /// the capitalised headword; anywhere else it is read in lowercase.
    fn exact(&self, token: &Token) -> Option<u32> {
        if token.is_capitalised()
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
        if let Some(base) = self.irregular.get(token) {
            return self.index.get(*base).copied();
        }
        let mut best: Option<u32> = None;
        let mut consider = |id: u32| {
            if best.is_none_or(|b| self.usage[id as usize] > self.usage[b as usize]) {
                best = Some(id);
            }
        };
        for (suffix, repl) in SUFFIXES {
            let Some(stem) = token.strip_suffix(suffix) else {
                continue;
            };
            if stem.chars().count() < 2 {
                continue;
            }
            if let Some(&id) = self.index.get(&format!("{stem}{repl}")) {
                consider(id);
            }
            if repl.is_empty()
                && let Some(undoubled) = undouble(stem)
                && let Some(&id) = self.index.get(undoubled)
            {
                consider(id);
            }
        }
        best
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
}

impl Token<'_> {
    pub fn is_capitalised(&self) -> bool {
        self.word.chars().next().is_some_and(char::is_uppercase)
    }
}

/// Splits definition text into alphabetic tokens that keep their case; hyphens and apostrophes separate.
pub fn tokens(text: &str) -> Vec<Token<'_>> {
    let mut out = Vec::new();
    let mut starts_sentence = true;
    let mut gap_from = 0;
    let mut chars = text.char_indices().peekable();
    while let Some((s, c)) = chars.next() {
        if !c.is_alphabetic() {
            continue;
        }
        let mut e = s + c.len_utf8();
        while let Some(&(i, c)) = chars.peek() {
            if !c.is_alphabetic() {
                break;
            }
            e = i + c.len_utf8();
            chars.next();
        }
        if text[gap_from..s].contains(['.', '!', '?', ';', ':', '\n']) {
            starts_sentence = true;
        }
        gap_from = e;
        out.push(Token {
            word: &text[s..e],
            starts_sentence,
        });
        starts_sentence = false;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let l = Lemmatizer::new(&index);
        let get = |t: &str| {
            l.resolve(&Token {
                word: t,
                starts_sentence: false,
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

    #[test]
    fn prefers_the_more_used_base_form() {
        let words = ["call", "calle"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index).with_usage(["to call, call out", "calle"].into_iter());
        let called = Token {
            word: "called",
            starts_sentence: false,
        };
        assert_eq!(l.resolve(&called).map(|i| words[i as usize]), Some("call"));
    }

    #[test]
    fn tokenizes_on_non_letters() {
        let t: Vec<_> = tokens("A-hunting, they're (Obs.) preëminent")
            .iter()
            .map(|t| t.word)
            .collect();
        assert_eq!(t, ["A", "hunting", "they", "re", "Obs", "preëminent"]);
    }

    #[test]
    fn marks_sentence_and_line_starts() {
        let t = tokens("A dog. Barks loudly; Polish\nsong: Old one");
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

    #[test]
    fn capitalised_token_prefers_the_capitalised_headword_mid_sentence() {
        let words = ["Polish", "polish", "Dogs"];
        let index = idx(&words);
        let l = Lemmatizer::new(&index);
        let get = |w: &str, start: bool| {
            l.resolve(&Token {
                word: w,
                starts_sentence: start,
            })
            .map(|i| words[i as usize])
        };
        assert_eq!(get("Polish", false), Some("Polish"));
        assert_eq!(get("Polish", true), Some("polish"));
        assert_eq!(get("polish", false), Some("polish"));
        assert_eq!(get("French", false), None);
    }
}
