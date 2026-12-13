/// How a structural clause relates the headword to a character it names.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Role {
    /// Named by 从X, either as meaning or as the shape it is built from.
    Component,
    /// The sound element of X聲, X亦聲 and X省聲.
    Phonetic,
    /// Named by 讀若X, a pronunciation guide.
    Reading,
    /// Named by 象X之形, a picture of the thing.
    Form,
    /// A variant or alternative form: 古文X, 籒文X, 或从X.
    Variant,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Reference {
    pub ch: char,
    pub role: Role,
}

/// An explanation divided into the text that defines the head and the characters its formulae name.
pub struct Split {
    /// Gloss clauses only, sentences joined by 。 and clauses by ，.
    pub gloss: String,
    /// Distinct structural references in order of first appearance.
    pub refs: Vec<Reference>,
}

const READING: [&str; 5] = ["讀若", "讀與", "讀如", "讀爲", "讀曰"];
const VARIANT: [&str; 6] = ["古文", "籒文", "籀文", "小篆", "篆文", "或作"];
const QUOTE_OPEN: [char; 3] = ['\u{201C}', '《', '\u{2018}'];
const QUOTE_CLOSE: [char; 3] = ['\u{201D}', '》', '\u{2019}'];

/// Splits one explanation: a clause is structural when it holds a formula (从, X聲, 讀若, 象, 古文,
/// 凡X之屬, and so on) outside quotations, and gloss otherwise, including 一曰 and 或曰 alternatives.
pub fn split(explanation: &str) -> Split {
    let mut sentences: Vec<String> = Vec::new();
    let mut refs: Vec<Reference> = Vec::new();
    let mut seen_structure = false;
    for (n, sentence) in cut(explanation, |c| c == '。', true)
        .into_iter()
        .enumerate()
    {
        let mut kept: Vec<&str> = Vec::new();
        let clauses = cut(sentence, |c| c == '，' || c == '；', false);
        for (i, &clause) in clauses.iter().enumerate() {
            let mut add = |r: Reference| {
                if !refs.contains(&r) {
                    refs.push(r);
                }
            };
            match classify(clause, seen_structure, n > 0) {
                Some(kind) => {
                    seen_structure = true;
                    kind.references(clause).into_iter().for_each(&mut add);
                }
                None => match label_for_variant(clause, clauses.get(i + 1)) {
                    Some(ch) => add(Reference {
                        ch,
                        role: Role::Variant,
                    }),
                    None => kept.push(clause),
                },
            }
        }
        if !kept.is_empty() {
            sentences.push(kept.join("，"));
        }
    }
    Split {
        gloss: sentences.join("。"),
        refs,
    }
}

#[derive(Clone, Copy)]
enum Kind {
    Reading,
    Series,
    Variant,
    Component,
    Phonetic,
    Form,
    Omission,
}

/// The lone character of an "X，古文Y" pair, where X labels the variant that follows.
fn label_for_variant(clause: &str, next: Option<&&str>) -> Option<char> {
    let mut chars = clause.trim().chars();
    let ch = chars.next().filter(|c| c.is_alphabetic())?;
    let follows = next.is_some_and(|n| matches!(classify(n, false, true), Some(Kind::Variant)));
    (chars.next().is_none() && follows).then_some(ch)
}

fn classify(clause: &str, seen_structure: bool, later_sentence: bool) -> Option<Kind> {
    let bare = unquoted(clause);
    let has = |pats: &[&str]| pats.iter().any(|p| bare.contains(p));
    if has(&READING) {
        Some(Kind::Reading)
    } else if bare.contains("之屬") {
        Some(Kind::Series)
    } else if has(&["或从", "或從"]) || has(&VARIANT) || bare.contains("或爲") {
        Some(Kind::Variant)
    } else if has(&["从", "從"])
        && (!bare.ends_with('也') || later_sentence && bare.starts_with(['从', '從']))
    {
        Some(Kind::Component)
    } else if seen_structure && is_phonetic(bare.strip_prefix("一曰").unwrap_or(&bare)) {
        Some(Kind::Phonetic)
    } else if bare.contains('象') {
        Some(Kind::Form)
    } else if bare.starts_with('省') || bare.ends_with('省') {
        Some(Kind::Omission)
    } else {
        None
    }
}

/// X聲, X亦聲, X省聲 or X、Y皆聲, with at most two characters named.
fn is_phonetic(bare: &str) -> bool {
    let Some(rest) = bare.strip_suffix('聲') else {
        return false;
    };
    let rest = rest.strip_suffix(['亦', '省', '皆']).unwrap_or(rest);
    let named = rest.chars().filter(|c| c.is_alphabetic()).count();
    (1..=2).contains(&named) && rest.chars().all(|c| c.is_alphabetic() || c == '、')
}

impl Kind {
    fn references(self, clause: &str) -> Vec<Reference> {
        let bare = unquoted(clause);
        let mut out = Vec::new();
        let mut push = |ch: char, role| out.push(Reference { ch, role });
        match self {
            Kind::Series => {}
            Kind::Reading => {
                let at = READING.iter().filter_map(|p| clause.find(p)).min();
                let tail = at.map_or("", |i| &clause[i..]);
                let tail = tail.strip_suffix('同').unwrap_or(tail);
                let skip = ['曰', '若', '與', '如', '爲', '讀'];
                for ch in tail
                    .chars()
                    .filter(|&c| c.is_alphabetic() && !skip.contains(&c))
                {
                    push(ch, Role::Reading);
                }
            }
            Kind::Variant => {
                let at = VARIANT
                    .iter()
                    .chain(&["或从", "或從", "或爲"])
                    .filter_map(|p| bare.find(p).map(|i| i + p.len()))
                    .min()
                    .unwrap_or(0);
                for ch in bare[at..].chars().filter(|c| c.is_alphabetic()) {
                    if !['从', '從', '字', '者'].contains(&ch) {
                        push(ch, Role::Variant);
                    }
                }
            }
            Kind::Component => {
                for seg in bare.split(['从', '從']).skip(1) {
                    let (comps, phonetic) = component_segment(seg);
                    comps.into_iter().for_each(|ch| push(ch, Role::Component));
                    phonetic.into_iter().for_each(|ch| push(ch, Role::Phonetic));
                }
            }
            Kind::Phonetic => {
                let (comps, phonetic) =
                    component_segment(bare.strip_prefix("一曰").unwrap_or(&bare));
                comps.into_iter().for_each(|ch| push(ch, Role::Component));
                phonetic.into_iter().for_each(|ch| push(ch, Role::Phonetic));
            }
            Kind::Form => {
                let skip = ['象', '形', '之', '其', '亦', '皆'];
                for ch in bare
                    .chars()
                    .filter(|c| c.is_alphabetic() && !skip.contains(c))
                {
                    push(ch, Role::Form);
                }
            }
            Kind::Omission => {
                for ch in bare
                    .chars()
                    .filter(|&c| c.is_alphabetic() && !"省者".contains(c))
                {
                    push(ch, Role::Component);
                }
            }
        }
        out
    }
}

/// The components named by one stretch of formula text and, when it ends in 聲, its phonetics:
/// the last character, or all of them after 皆. X亦聲 makes X a component too.
fn component_segment(seg: &str) -> (Vec<char>, Vec<char>) {
    let mut chars: Vec<char> = seg
        .chars()
        .filter(|&c| c.is_alphabetic() && !"亦省聲皆並又".contains(c))
        .collect();
    if !seg.ends_with('聲') {
        return (chars, Vec::new());
    }
    let phonetic = if seg.contains('皆') {
        std::mem::take(&mut chars)
    } else {
        chars.pop().into_iter().collect()
    };
    if seg.contains('亦') {
        chars.extend(&phonetic);
    }
    (chars, phonetic)
}

/// The clause with quotations and book titles removed.
fn unquoted(clause: &str) -> String {
    let mut depth = 0usize;
    let mut out = String::new();
    for ch in clause.chars() {
        if QUOTE_OPEN.contains(&ch) {
            depth += 1;
        } else if QUOTE_CLOSE.contains(&ch) {
            depth = depth.saturating_sub(1);
        } else if depth == 0 {
            out.push(ch);
        }
    }
    out
}

/// Cuts at separators outside quotations. With `after_quote`, a closing quote that follows a 。
/// also ends the sentence, because a quotation's own full stop is the stop of the clause around it.
fn cut(s: &str, is_sep: fn(char) -> bool, after_quote: bool) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0;
    let mut prev = ' ';
    for (i, ch) in s.char_indices() {
        let end = i + ch.len_utf8();
        if QUOTE_OPEN.contains(&ch) {
            depth += 1;
        } else if QUOTE_CLOSE.contains(&ch) {
            depth = depth.saturating_sub(1);
            if after_quote && depth == 0 && prev == '。' {
                parts.push(&s[start..end]);
                start = end;
            }
        } else if depth == 0 && is_sep(ch) {
            parts.push(&s[start..i]);
            start = end;
        }
        prev = ch;
    }
    parts.push(&s[start..]);
    parts.retain(|p| !p.trim().is_empty());
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roles(s: &Split, role: Role) -> String {
        s.refs
            .iter()
            .filter(|r| r.role == role)
            .map(|r| r.ch)
            .collect()
    }

    #[test]
    fn plain_gloss_then_component_and_phonetic() {
        let s = split("諦也。王天下之號也。从丄朿聲。");
        assert_eq!(s.gloss, "諦也。王天下之號也");
        assert_eq!(roles(&s, Role::Component), "丄");
        assert_eq!(roles(&s, Role::Phonetic), "朿");
    }

    #[test]
    fn two_components_and_a_phonetic_that_is_also_one() {
        let s = split("履也。所以事神致福也。从示从豊，豊亦聲。");
        assert_eq!(s.gloss, "履也。所以事神致福也");
        assert_eq!(roles(&s, Role::Component), "示豊");
        assert_eq!(roles(&s, Role::Phonetic), "豊");
    }

    #[test]
    fn abbreviated_phonetic_after_a_comma() {
        let s = split("戒，潔也。从示，齊省聲。");
        assert_eq!(s.gloss, "戒，潔也");
        assert_eq!(roles(&s, Role::Component), "示");
        assert_eq!(roles(&s, Role::Phonetic), "齊");
    }

    #[test]
    fn alternative_glosses_stay_and_a_quotation_stays_whole() {
        let s = split(
            "設緜蕝爲營，以禳風雨也。从示，榮省聲。一曰禜、衞，使灾不生。《禮記》曰：\u{201C}雩，禜。祭水旱。\u{201D}",
        );
        assert_eq!(
            s.gloss,
            "設緜蕝爲營，以禳風雨也。一曰禜、衞，使灾不生。《禮記》曰：\u{201C}雩，禜。祭水旱。\u{201D}"
        );
        assert_eq!(roles(&s, Role::Phonetic), "榮");
    }

    #[test]
    fn a_formula_after_a_quotation_is_split_off() {
        let s = split(
            "斧也。从戈𠄌聲。《司馬法》曰：\u{201C}夏執玄戉，殷執白戚。\u{201D}凡戉之屬皆从戉。",
        );
        assert_eq!(
            s.gloss,
            "斧也。《司馬法》曰：\u{201C}夏執玄戉，殷執白戚。\u{201D}"
        );
        assert_eq!(roles(&s, Role::Component), "戈");
        assert_eq!(roles(&s, Role::Phonetic), "𠄌");
    }

    #[test]
    fn reading_with_a_quoted_guide_and_a_later_alternative() {
        let s = split("石之次玉者。从玉丰聲。讀若《詩》曰\u{201C}瓜瓞菶菶\u{201D}。一曰若𧊧蚌。");
        assert_eq!(s.gloss, "石之次玉者。一曰若𧊧蚌");
        assert_eq!(roles(&s, Role::Reading), "詩瓜瓞菶");
    }

    #[test]
    fn a_series_marker_names_nothing() {
        let s = split("惟初太始，道立於一，造分天地，化成萬物。凡一之屬皆从一。");
        assert_eq!(s.gloss, "惟初太始，道立於一，造分天地，化成萬物");
        assert!(s.refs.is_empty());
    }

    #[test]
    fn a_sound_word_is_a_gloss_until_a_formula_precedes_it() {
        assert_eq!(split("玉聲。").gloss, "玉聲");
        assert_eq!(split("玉聲也。从玉令聲。").gloss, "玉聲也");
        let s = split("口齗骨也。象口齒之形。止聲。");
        assert_eq!(s.gloss, "口齗骨也");
        assert_eq!(roles(&s, Role::Form), "口齒");
        assert_eq!(roles(&s, Role::Phonetic), "止");
    }

    #[test]
    fn a_composition_note_after_the_first_sentence_is_structural() {
        let s = split("磔也。从舛在木上也。");
        assert_eq!(s.gloss, "磔也");
        assert_eq!(split("从上擊下也。").gloss, "从上擊下也");
        assert_eq!(split("水从雲下也。").gloss, "水从雲下也");
    }

    #[test]
    fn a_variant_form_is_not_a_gloss() {
        let s = split("尸或从又。");
        assert_eq!(s.gloss, "");
        assert_eq!(roles(&s, Role::Variant), "又");
    }

    #[test]
    fn empty_explanation() {
        let s = split("");
        assert!(s.gloss.is_empty() && s.refs.is_empty());
    }
}
