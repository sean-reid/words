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
}

impl<'a> Lemmatizer<'a> {
    pub fn new(index: &'a HashMap<String, u32>) -> Self {
        Self {
            index,
            irregular: IRREGULAR.iter().copied().collect(),
        }
    }

    /// Resolves a lowercase token to a headword id: the token itself, an irregular form, then suffix rules.
    pub fn resolve(&self, token: &str) -> Option<u32> {
        if let Some(&id) = self.index.get(token) {
            return Some(id);
        }
        if let Some(base) = self.irregular.get(token) {
            return self.index.get(*base).copied();
        }
        for (suffix, repl) in SUFFIXES {
            let Some(stem) = token.strip_suffix(suffix) else {
                continue;
            };
            if stem.chars().count() < 2 {
                continue;
            }
            let cand = format!("{stem}{repl}");
            if let Some(&id) = self.index.get(&cand) {
                return Some(id);
            }
            if repl.is_empty()
                && let Some(undoubled) = undouble(stem)
            {
                if let Some(&id) = self.index.get(undoubled) {
                    return Some(id);
                }
            }
        }
        None
    }
}

fn undouble(stem: &str) -> Option<&str> {
    let b = stem.as_bytes();
    let n = b.len();
    (n >= 3 && b[n - 1] == b[n - 2] && !b"aeiou".contains(&b[n - 1])).then(|| &stem[..n - 1])
}

/// Splits definition text into lowercase alphabetic tokens; hyphens and apostrophes separate.
pub fn tokens(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_alphabetic())
        .filter(|t| !t.is_empty())
        .map(str::to_lowercase)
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
        let get = |t: &str| l.resolve(t).map(|i| words[i as usize]);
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
    fn tokenizes_on_non_letters() {
        let t: Vec<_> = tokens("A-hunting, they're (Obs.) preëminent").collect();
        assert_eq!(t, ["a", "hunting", "they", "re", "obs", "preëminent"]);
    }
}
