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

impl Role {
    /// The role number in structure.bin.
    pub fn code(self) -> u8 {
        self as u8
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Reference {
    pub ch: char,
    pub role: Role,
}

/// A formula kept as text because it is a phrase, not a list of characters: a description of form,
/// or a reading longer than one character, with the title of the book it quotes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Text {
    pub role: Role,
    pub text: String,
    pub note: Option<String>,
}

/// An explanation divided into the text that defines the head and the characters its formulae name.
pub struct Split {
    /// Gloss clauses only, sentences joined by 。 and clauses by ，.
    pub gloss: String,
    /// Distinct structural references in order of first appearance.
    pub refs: Vec<Reference>,
    /// Distinct phrases in order of first appearance.
    pub texts: Vec<Text>,
}

const READING: [&str; 6] = ["讀若", "讀又若", "讀與", "讀如", "讀爲", "讀曰"];
const VARIANT: [&str; 9] = [
    "古文", "籒文", "籀文", "小篆", "篆文", "或从", "或從", "或爲", "或作",
];
const ALTERNATIVE: [&str; 4] = ["一曰", "或曰", "或說", "又"];
const LEADS: [&str; 4] = ["亦", "皆", "並", "又"];
const QUOTE_OPEN: [char; 3] = ['\u{201C}', '《', '\u{2018}'];
const QUOTE_CLOSE: [char; 3] = ['\u{201D}', '》', '\u{2019}'];

/// Splits one explanation: a clause is structural when it holds a formula (从, X聲, 讀若, 象, 古文,
/// 凡X之屬, and so on) outside quotations, and gloss otherwise, including 一曰 and 或曰 alternatives.
pub fn split(explanation: &str) -> Split {
    let mut sentences: Vec<String> = Vec::new();
    let mut refs: Vec<Reference> = Vec::new();
    let mut texts: Vec<Text> = Vec::new();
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
                    match kind.phrase(clause) {
                        Some(t) if !texts.contains(&t) => texts.push(t),
                        Some(_) => {}
                        None => kind.references(clause).into_iter().for_each(&mut add),
                    }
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
        texts,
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
    let b = bare.trim();
    let core = strip_any(b, &ALTERNATIVE);
    let lead = strip_any(core, &LEADS);
    if starts_any(core, &READING) {
        Some(Kind::Reading)
    } else if b.starts_with('凡') && b.contains("之屬") {
        Some(Kind::Series)
    } else if is_variant(lead) {
        Some(Kind::Variant)
    } else if (starts_any(lead, &["从", "從"])
        && (!b.ends_with('也') || later_sentence && b.starts_with(['从', '從'])))
        || ends_in_all_follow(b)
    {
        Some(Kind::Component)
    } else if (seen_structure && is_phonetic(b))
        || (is_phonetic(core) && (core.ends_with("省聲") || core.ends_with("亦聲")))
    {
        Some(Kind::Phonetic)
    } else if seen_structure && omitted(b).is_some() {
        Some(Kind::Omission)
    } else if is_form(lead) {
        Some(Kind::Form)
    } else {
        None
    }
}

fn starts_any(s: &str, pats: &[&str]) -> bool {
    pats.iter().any(|p| s.starts_with(p))
}

fn strip_any<'a>(s: &'a str, pats: &[&str]) -> &'a str {
    pats.iter().find_map(|p| s.strip_prefix(p)).unwrap_or(s)
}

/// X、Y皆从Z: a list of characters that share a component, with at most two characters after 皆从.
fn ends_in_all_follow(b: &str) -> bool {
    ["皆从", "皆從"]
        .iter()
        .filter_map(|p| b.rfind(p).map(|i| &b[i + p.len()..]))
        .any(|tail| (1..=2).contains(&tail.chars().count()))
}

/// 古文X, 籒文X, 小篆X, X或从Y, X或爲Y: the formula opens the clause, after at most one character.
fn is_variant(lead: &str) -> bool {
    let after_one = lead.chars().next().map_or("", |c| &lead[c.len_utf8()..]);
    starts_any(lead, &["古文", "籒文", "籀文", "小篆", "篆文", "或作"])
        || [lead, after_one]
            .iter()
            .any(|t| starts_any(t, &["或从", "或從", "或爲", "或作"]))
}

/// 象形, 象X之形 and the other descriptions that open with 象, apart from a bare 象也, which glosses
/// a word; or X象Y with a one-character subject and no closing 也.
fn is_form(lead: &str) -> bool {
    if let Some(tail) = lead.strip_prefix('象') {
        return !tail.strip_suffix('也').unwrap_or(tail).is_empty();
    }
    let mut chars = lead.chars();
    chars.next().is_some() && chars.next() == Some('象') && !lead.ends_with('也')
}

/// The character abbreviated in "X省" or "故从X省", a clause that follows another formula.
fn omitted(b: &str) -> Option<char> {
    let b = b.strip_prefix('故').unwrap_or(b);
    let b = b.strip_prefix(['从', '從']).unwrap_or(b);
    let mut chars = b.strip_suffix('省')?.chars();
    let ch = chars.next().filter(|c| c.is_alphabetic())?;
    chars.next().is_none().then_some(ch)
}

/// X聲, X亦聲 or X省聲 with one character named, or X、Y皆聲.
fn is_phonetic(bare: &str) -> bool {
    let Some(rest) = bare.strip_suffix('聲') else {
        return false;
    };
    let named = |t: &str| t.chars().filter(|c| c.is_alphabetic()).count();
    if let Some(list) = rest.strip_suffix('皆') {
        return named(list) == 2 && list.contains('、');
    }
    let rest = rest.strip_suffix(['亦', '省']).unwrap_or(rest);
    named(rest) == 1 && rest.chars().all(char::is_alphabetic)
}

impl Kind {
    /// The clause as one phrase, for the kinds that are not a list of characters.
    fn phrase(self, clause: &str) -> Option<Text> {
        match self {
            Kind::Form => Some(Text {
                role: Role::Form,
                text: unquoted(clause).trim().to_string(),
                note: None,
            }),
            Kind::Reading => reading_phrase(clause),
            _ => None,
        }
    }

    fn references(self, clause: &str) -> Vec<Reference> {
        let bare = unquoted(clause);
        let mut out = Vec::new();
        let mut push = |ch: char, role| out.push(Reference { ch, role });
        match self {
            Kind::Series | Kind::Form => {}
            Kind::Reading => {
                let at = READING.iter().filter_map(|p| clause.find(p)).min();
                let tail = at.map_or("", |i| &clause[i..]);
                let tail = tail.strip_suffix('同').unwrap_or(tail);
                let skip = ['曰', '若', '又', '與', '如', '爲', '讀'];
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
                let (comps, phonetic) = component_segment(strip_any(bare.trim(), &ALTERNATIVE));
                comps.into_iter().for_each(|ch| push(ch, Role::Component));
                phonetic.into_iter().for_each(|ch| push(ch, Role::Phonetic));
            }
            Kind::Omission => {
                omitted(bare.trim())
                    .into_iter()
                    .for_each(|ch| push(ch, Role::Component));
            }
        }
        out
    }
}

/// The reading after 讀若 and the like, when it is a quotation or longer than one character: the quoted
/// words, or the characters when nothing is quoted, and the title of the book it comes from.
fn reading_phrase(clause: &str) -> Option<Text> {
    let at = READING.iter().filter_map(|p| clause.find(p)).min()?;
    let tail = &clause[at..];
    let tail = tail.strip_suffix('同').unwrap_or(tail);
    let inside = |open: &[char], close: &[char]| {
        let mut found = String::new();
        let mut depth = 0usize;
        for (i, ch) in tail.char_indices() {
            if open.contains(&ch) && tail[i + ch.len_utf8()..].contains(close) {
                depth += 1;
            } else if close.contains(&ch) {
                depth = depth.saturating_sub(1);
            } else if depth > 0 && ch.is_alphabetic() {
                found.push(ch);
            }
        }
        found
    };
    let quoted = inside(&['\u{201C}', '\u{2018}'], &['\u{201D}', '\u{2019}']);
    let book = inside(&['《'], &['》']);
    let skip = ['曰', '若', '又', '與', '如', '爲', '讀'];
    let bare: String = unquoted(tail)
        .chars()
        .filter(|&c| c.is_alphabetic() && !skip.contains(&c))
        .collect();
    let text = if quoted.is_empty() { bare } else { quoted };
    if book.is_empty() && text.chars().count() <= 1 {
        return None;
    }
    (!text.is_empty()).then_some(Text {
        role: Role::Reading,
        text,
        note: (!book.is_empty()).then_some(book),
    })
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
    for (i, ch) in clause.char_indices() {
        if opens(clause, i, ch) {
            depth += 1;
        } else if QUOTE_CLOSE.contains(&ch) {
            depth = depth.saturating_sub(1);
        } else if depth == 0 && !QUOTE_OPEN.contains(&ch) {
            out.push(ch);
        }
    }
    out
}

/// Whether `ch` at byte `i` opens a quotation: it must be an opening mark with a closing one after it,
/// so a stray open mark does not swallow the rest of the text.
fn opens(s: &str, i: usize, ch: char) -> bool {
    QUOTE_OPEN.contains(&ch) && s[i + ch.len_utf8()..].contains(QUOTE_CLOSE)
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
        if opens(s, i, ch) {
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

    fn phrases(s: &Split, role: Role) -> Vec<String> {
        s.texts
            .iter()
            .filter(|t| t.role == role)
            .map(|t| match &t.note {
                Some(n) => format!("{}({n})", t.text),
                None => t.text.clone(),
            })
            .collect()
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
        assert_eq!(roles(&s, Role::Reading), "");
        assert_eq!(phrases(&s, Role::Reading), ["瓜瓞菶菶(詩)"]);
    }

    #[test]
    fn a_reading_of_one_character_stays_a_character_and_a_longer_one_is_a_phrase() {
        let s = split("从口。讀若汲。");
        assert_eq!(roles(&s, Role::Reading), "汲");
        assert!(s.texts.is_empty());
        let s = split("从口。讀若\u{201C}汲\u{201D}。");
        assert_eq!(roles(&s, Role::Reading), "汲");
        assert!(s.texts.is_empty());
        let s = split("从口。讀若某某。");
        assert_eq!(roles(&s, Role::Reading), "");
        assert_eq!(phrases(&s, Role::Reading), ["某某"]);
        let s = split("从口。讀若《春秋傳》曰\u{201C}嫯而不亂\u{201D}。");
        assert_eq!(phrases(&s, Role::Reading), ["嫯而不亂(春秋傳)"]);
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
        assert_eq!(phrases(&s, Role::Form), ["象口齒之形"]);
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

    #[test]
    fn plain_glosses_that_use_a_formula_character_survive() {
        for gloss in [
            "凡艸曰零，木曰落",
            "相從也",
            "須從也",
            "水从雲下也",
            "巿以象之",
            "目有察省見也",
            "或生於山",
            "大篆之體",
            "春秋時有篆文之法",
            "凡民罔不憝",
        ] {
            let s = split(&format!("{gloss}。"));
            assert_eq!(s.gloss, gloss, "{gloss}");
            assert!(s.refs.is_empty(), "{gloss}");
        }
    }

    #[test]
    fn formulae_are_recognised_at_the_clause_start() {
        assert!(split("象形。").gloss.is_empty());
        assert_eq!(phrases(&split("象人立形。"), Role::Form), ["象人立形"]);
        assert_eq!(phrases(&split("巛象髪。"), Role::Form), ["巛象髪"]);
        assert_eq!(roles(&split("籒文蓐从茻。"), Role::Variant), "蓐茻");
        assert_eq!(roles(&split("敗、賊皆从貝。"), Role::Component), "貝");
        assert!(split("敗、賊皆从貝。").gloss.is_empty());
        assert!(split("从老省，易省聲。").gloss.is_empty());
    }

    #[test]
    fn an_alternative_gloss_is_not_a_phonetic() {
        let s = split("鳴也。从口，X聲。一曰鳥聲。或曰牛聲。");
        assert_eq!(s.gloss, "鳴也。一曰鳥聲。或曰牛聲");
        assert_eq!(roles(&s, Role::Phonetic), "X");
        let s = split("祭也。一曰从兌省。");
        assert_eq!(s.gloss, "祭也");
        assert_eq!(roles(&s, Role::Component), "兌");
    }

    #[test]
    fn an_unbalanced_open_quote_does_not_swallow_the_rest() {
        let s = split("水也。《未完。从水，巨聲。");
        assert_eq!(s.gloss, "水也。《未完");
        assert_eq!(roles(&s, Role::Phonetic), "巨");
        let s = split("水也。从水\u{201C}巨聲。");
        assert_eq!(roles(&s, Role::Component), "水");
        assert_eq!(roles(&s, Role::Phonetic), "巨");
    }

    fn survives(text: &str) {
        let s = split(&format!("{text}。"));
        assert_eq!(s.gloss, text, "{text}");
        assert!(s.refs.is_empty(), "{text}");
    }

    #[test]
    fn marks_inside_a_gloss_are_not_formulae() {
        survives("以讀若之法注之");
        survives("木名，似桃之屬也");
        survives("諸侯皆从天子而朝");
        survives("其說或爲異");
        survives("有古文之體");
        survives("以篆文為準");
        survives("象也");
    }

    #[test]
    fn a_long_gloss_ending_in_a_sound_word_is_not_a_phonetic() {
        let s = split("从口，鳥鳴聲。");
        assert_eq!(s.gloss, "鳥鳴聲");
        assert_eq!(roles(&s, Role::Phonetic), "");
    }

    #[test]
    fn a_description_of_form_after_a_formula_is_structural() {
        let s = split("从金。象角。");
        assert!(s.gloss.is_empty());
        assert_eq!(phrases(&s, Role::Form), ["象角"]);
        assert_eq!(phrases(&split("象踞。"), Role::Form), ["象踞"]);
        assert_eq!(
            phrases(&split("象人兩脛後有致之者。"), Role::Form),
            ["象人兩脛後有致之者"]
        );
    }

    #[test]
    fn an_abbreviation_after_a_formula_is_structural_and_commentary_is_not() {
        let s = split("从牛，冬省。");
        assert!(s.gloss.is_empty());
        assert_eq!(roles(&s, Role::Component), "牛冬");
        survives("目有察省");
        let quoted = "李陽冰曰：\u{201C}自非聲，从劓省。\u{201D}";
        assert_eq!(split(quoted).gloss, quoted);
    }

    #[test]
    fn an_alternative_phonetic_is_told_from_a_sound_gloss() {
        let s = split("鳴也。从口，X聲。一曰焚省聲。一曰虎聲。");
        assert_eq!(s.gloss, "鳴也。一曰虎聲");
        assert_eq!(roles(&s, Role::Phonetic), "X焚");
    }
}
