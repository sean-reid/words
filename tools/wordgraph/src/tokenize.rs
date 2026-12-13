use crate::lemma::Token;
use unicode_segmentation::UnicodeSegmentation;

const BREAKS: &[char] = &['.', '!', '?', ';', ':', '\n', '。', '！', '？', '；', '：'];

/// UAX #29 word segments that contain a letter or digit. A segment that opens with one of `elisions`
/// followed by an apostrophe (straight or curly) and more letters keeps only the part after the apostrophe.
pub fn words<'a>(text: &'a str, elisions: &[&str]) -> Vec<Token<'a>> {
    let mut out = Vec::new();
    let mut starts_sentence = true;
    let mut gap_from = 0;
    for (s, seg) in text.split_word_bound_indices() {
        if !seg.chars().any(char::is_alphanumeric) {
            continue;
        }
        starts_sentence |= text[gap_from..s].contains(BREAKS);
        let word = unelided(seg, elisions);
        out.push(Token {
            word,
            starts_sentence,
            span: (s + seg.len() - word.len(), s + seg.len()),
        });
        starts_sentence = false;
        gap_from = s + seg.len();
    }
    out
}

fn unelided<'a>(seg: &'a str, elisions: &[&str]) -> &'a str {
    let Some((head, rest)) = seg.split_once(['\'', '\u{2019}']) else {
        return seg;
    };
    let elided = elisions.iter().any(|e| head.to_lowercase() == *e);
    if elided && rest.chars().next().is_some_and(char::is_alphanumeric) {
        rest
    } else {
        seg
    }
}

/// One token per alphabetic character.
pub fn chars(text: &str) -> Vec<Token<'_>> {
    let mut out = Vec::new();
    let mut starts_sentence = true;
    for (s, c) in text.char_indices() {
        if c.is_alphabetic() {
            out.push(Token {
                word: &text[s..s + c.len_utf8()],
                starts_sentence,
                span: (s, s + c.len_utf8()),
            });
            starts_sentence = false;
        } else if BREAKS.contains(&c) {
            starts_sentence = true;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::FRENCH;

    fn flat<'a>(t: &[Token<'a>]) -> Vec<(&'a str, bool)> {
        t.iter().map(|t| (t.word, t.starts_sentence)).collect()
    }

    #[test]
    fn words_split_on_punctuation_and_mark_sentence_starts() {
        let t = words("mi toki e nimi \"ale\". sina pona?\nseme", &[]);
        assert_eq!(
            flat(&t),
            [
                ("mi", true),
                ("toki", false),
                ("e", false),
                ("nimi", false),
                ("ale", false),
                ("sina", true),
                ("pona", false),
                ("seme", true),
            ]
        );
    }

    fn plain<'a>(t: &[Token<'a>]) -> Vec<&'a str> {
        t.iter().map(|t| t.word).collect()
    }

    #[test]
    fn elided_prefixes_drop_before_either_apostrophe() {
        let text = "l'homme d\u{2019}un qu'il j\u{2019}ai n'a s\u{2019}est c'est m\u{2019}a t'a jusqu'à lorsqu\u{2019}il puisqu'on";
        assert_eq!(
            plain(&words(text, FRENCH.elisions)),
            [
                "homme", "un", "il", "ai", "a", "est", "est", "a", "a", "à", "il", "on"
            ]
        );
    }

    #[test]
    fn elision_ignores_case_and_keeps_the_sentence_start() {
        let t = words("L\u{2019}Europe, d'Asie. Qu'importe", FRENCH.elisions);
        assert_eq!(
            flat(&t),
            [("Europe", true), ("Asie", false), ("importe", true)]
        );
    }

    #[test]
    fn words_that_only_start_like_an_elision_stay_whole() {
        let text = "aujourd'hui quelqu\u{2019}un prud'homme presqu'île l' d'";
        assert_eq!(
            plain(&words(text, FRENCH.elisions)),
            [
                "aujourd'hui",
                "quelqu\u{2019}un",
                "prud'homme",
                "presqu'île",
                "l",
                "d"
            ]
        );
    }

    #[test]
    fn without_elisions_an_apostrophe_word_stays_whole() {
        assert_eq!(plain(&words("l'homme", &[])), ["l'homme"]);
    }

    #[test]
    fn chars_gives_one_token_per_character() {
        let t = chars("天，颠也。至高");
        assert_eq!(
            flat(&t),
            [
                ("天", true),
                ("颠", false),
                ("也", false),
                ("至", true),
                ("高", false)
            ]
        );
    }
}
