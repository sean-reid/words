use crate::lemma::Token;
use unicode_segmentation::UnicodeSegmentation;

const BREAKS: &[char] = &['.', '!', '?', ';', ':', '\n', '。', '！', '？', '；', '：'];

/// UAX #29 word segments that contain a letter or digit.
pub fn words(text: &str) -> Vec<Token<'_>> {
    let mut out = Vec::new();
    let mut starts_sentence = true;
    let mut gap_from = 0;
    for (s, seg) in text.split_word_bound_indices() {
        if !seg.chars().any(char::is_alphanumeric) {
            continue;
        }
        starts_sentence |= text[gap_from..s].contains(BREAKS);
        out.push(Token {
            word: seg,
            starts_sentence,
        });
        starts_sentence = false;
        gap_from = s + seg.len();
    }
    out
}

/// One token per alphabetic character.
#[allow(dead_code)]
pub fn chars(text: &str) -> Vec<Token<'_>> {
    let mut out = Vec::new();
    let mut starts_sentence = true;
    for (s, c) in text.char_indices() {
        if c.is_alphabetic() {
            out.push(Token {
                word: &text[s..s + c.len_utf8()],
                starts_sentence,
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

    fn flat<'a>(t: &[Token<'a>]) -> Vec<(&'a str, bool)> {
        t.iter().map(|t| (t.word, t.starts_sentence)).collect()
    }

    #[test]
    fn words_split_on_punctuation_and_mark_sentence_starts() {
        let t = words("mi toki e nimi \"ale\". sina pona?\nseme");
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
