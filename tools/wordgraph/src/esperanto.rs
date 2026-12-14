/// How far an Esperanto word is reduced toward a dictionary form. Each stage is tried only when the
/// earlier ones found no headword.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Stage {
    /// Accusative -n and plural -j off; a verb form to its infinitive.
    Endings,
    /// The same root as another word class (bone to bona), and a participle to its verb.
    Classes,
    /// One prefix or suffix off the root, or off the verb root of a participle. A word that lost
    /// -ig or -iĝ prefers the verb, then the adjective, over every other candidate.
    Affixes,
}

pub const STAGES: [Stage; 3] = [Stage::Endings, Stage::Classes, Stage::Affixes];

const PREFIXES: &[&str] = &[
    "mal", "re", "ek", "dis", "mis", "ge", "bo", "pra", "eks", "fi", "ĉef",
];

const SUFFIXES: &[&str] = &[
    "ig", "iĝ", "ul", "ej", "ist", "ar", "et", "eg", "ad", "aĵ", "ind", "ebl", "em", "ec", "in",
    "an", "er", "id", "uj", "il", "ing", "um", "end",
];

const PARTICIPLES: &[&str] = &["ant", "int", "ont", "at", "it", "ot"];

const CLASSES: [&str; 4] = ["o", "a", "e", "i"];

/// The spellings a lowercase `word` may stand for at `stage`, in groups from best to worst; each
/// group is a set of guesses of equal rank. The caller keeps the ones that are headwords.
pub fn candidates(word: &str, stage: Stage) -> Vec<Vec<String>> {
    let rest = word
        .strip_suffix('n')
        .filter(|r| r.ends_with(['o', 'a', 'e', 'j', 'u', 'i']))
        .unwrap_or(word);
    let rest = rest
        .strip_suffix('j')
        .filter(|r| r.ends_with(['o', 'a', 'u']))
        .unwrap_or(rest);
    let (stem, verb) = split(rest);
    let mut seen: Vec<String> = Vec::new();
    let mut groups: Vec<Vec<String>> = vec![Vec::new(); 3];
    let mut add = |group: usize, c: String| {
        if c != word && !seen.contains(&c) {
            seen.push(c.clone());
            groups[group].push(c);
        }
    };
    match stage {
        Stage::Endings => {
            add(0, rest.to_string());
            if verb {
                add(0, format!("{stem}i"));
            }
        }
        Stage::Classes => {
            for end in CLASSES {
                add(0, format!("{stem}{end}"));
            }
            if let Some(verb_stem) = participle(stem) {
                add(0, format!("{verb_stem}i"));
            }
        }
        Stage::Affixes => {
            let roots = std::iter::once(stem).chain(participle(stem));
            for root in roots {
                for s in ["ig", "iĝ"] {
                    if let Some(r) = root.strip_suffix(s).filter(|r| r.chars().count() >= 2) {
                        add(0, format!("{r}i"));
                        add(1, format!("{r}a"));
                    }
                }
                for p in PREFIXES {
                    if let Some(r) = root.strip_prefix(p).filter(|r| r.chars().count() >= 3) {
                        CLASSES.iter().for_each(|e| add(2, format!("{r}{e}")));
                    }
                }
                for s in SUFFIXES {
                    if let Some(r) = root.strip_suffix(s).filter(|r| r.chars().count() >= 2) {
                        CLASSES.iter().for_each(|e| add(2, format!("{r}{e}")));
                    }
                }
            }
        }
    }
    groups.retain(|g| !g.is_empty());
    groups
}

/// The root of a word without its grammatical ending, and whether the ending is a verb's.
fn split(word: &str) -> (&str, bool) {
    for end in ["as", "is", "os", "us"] {
        if let Some(stem) = word.strip_suffix(end) {
            return (stem, true);
        }
    }
    if let Some(stem) = word.strip_suffix(['u', 'i']) {
        return (stem, true);
    }
    match word.strip_suffix(['o', 'a', 'e']) {
        Some(stem) => (stem, false),
        None => (word, false),
    }
}

/// The verb root a participle stem is built on.
fn participle(stem: &str) -> Option<&str> {
    PARTICIPLES
        .iter()
        .find_map(|p| stem.strip_suffix(p))
        .filter(|s| s.chars().count() >= 2)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(word: &str, stage: Stage) -> Vec<String> {
        candidates(word, stage).concat()
    }

    #[test]
    fn plural_and_accusative_come_off_before_anything_else() {
        assert_eq!(at("bonajn", Stage::Endings), ["bona"]);
        assert_eq!(at("vortojn", Stage::Endings), ["vorto"]);
        assert_eq!(at("hejmen", Stage::Endings), ["hejme"]);
        assert_eq!(at("kiun", Stage::Endings)[0], "kiu");
        assert_eq!(at("ilin", Stage::Endings)[0], "ili");
    }

    #[test]
    fn verb_forms_reduce_to_the_infinitive() {
        for w in ["parolas", "parolis", "parolos", "parolus", "parolu"] {
            assert_eq!(at(w, Stage::Endings).last().unwrap(), "paroli", "{w}");
        }
    }

    #[test]
    fn a_word_class_swap_keeps_the_root() {
        assert_eq!(at("bone", Stage::Classes), ["bono", "bona", "boni"]);
        assert_eq!(at("farita", Stage::Classes).last().unwrap(), "fari");
    }

    #[test]
    fn affixes_come_off_one_at_a_time() {
        assert!(at("malbona", Stage::Affixes).contains(&"bona".to_string()));
        assert!(at("bonigas", Stage::Affixes).contains(&"bona".to_string()));
        assert!(at("reg", Stage::Affixes).is_empty());
    }

    #[test]
    fn a_causative_prefers_the_verb_then_the_adjective() {
        let groups = candidates("bonigas", Stage::Affixes);
        assert_eq!(groups[0], ["boni"]);
        assert_eq!(groups[1], ["bona"]);
        assert!(groups[2].contains(&"bono".to_string()));
        assert_eq!(candidates("boniĝi", Stage::Affixes)[0], ["boni"]);
    }

    #[test]
    fn a_participle_root_takes_one_affix() {
        let c = at("malfaritajn", Stage::Affixes);
        assert!(
            c.contains(&"fari".to_string()) || c.contains(&"fara".to_string()),
            "{c:?}"
        );
    }
}
