use crate::source::Sense;
use std::ops::Range;

/// A run of a sense's text, by byte offset and length, that stands for another word's node.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link {
    pub start: u32,
    pub len: u32,
    pub node: u32,
}

/// One sense of a word as shown: its part of speech, its text with whitespace collapsed, and the
/// links into the graph.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DefSense {
    pub pos: Option<String>,
    pub text: String,
    pub links: Vec<Link>,
}

/// Each node's senses, in the order of the node's text.
pub type Definitions = Vec<Vec<DefSense>>;

/// A token of a node's text that resolved to another node: byte range of the text, target.
pub type Hit = (usize, usize, u32);

/// `text` with whitespace runs collapsed to one space and the ends trimmed, and for each byte offset
/// of `text` (and its end) the offset in the result.
fn tidy(text: &str) -> (String, Vec<u32>) {
    let mut out = String::with_capacity(text.len());
    let mut map = Vec::with_capacity(text.len() + 1);
    let mut gap = false;
    for (i, c) in text.char_indices() {
        if c.is_whitespace() {
            gap = !out.is_empty();
        } else {
            if gap {
                out.push(' ');
                gap = false;
            }
            map.push(out.len() as u32);
            out.push(c);
        }
        let at = out.len() as u32;
        while map.len() < i + c.len_utf8() {
            map.push(at);
        }
    }
    map.push(out.len() as u32);
    (out, map)
}

/// The senses of one node. `senses` are ranges of `text` in order, and `hits` the links found in the
/// whole text in order; a hit goes to the sense that holds it.
pub fn senses(text: &str, senses: &[Sense], hits: &[Hit]) -> Vec<DefSense> {
    let mut next = 0;
    let mut out = Vec::new();
    for s in senses {
        let Range { start, end } = s.range;
        let (shown, map) = tidy(&text[start..end]);
        if shown.is_empty() {
            continue;
        }
        while next < hits.len() && hits[next].0 < start {
            next += 1;
        }
        let mut links = Vec::new();
        for &(from, to, node) in hits[next..].iter().take_while(|h| h.0 < end) {
            if to > end {
                continue;
            }
            let (a, b) = (map[from - start], map[to - start]);
            links.push(Link {
                start: a,
                len: b - a,
                node,
            });
        }
        out.push(DefSense {
            pos: s.pos.clone(),
            text: shown,
            links,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sense(range: Range<usize>) -> Sense {
        Sense { pos: None, range }
    }

    #[test]
    fn collapses_whitespace_and_keeps_offsets_on_the_same_characters() {
        let text = "  A   dog\n barks  ";
        let (shown, map) = tidy(text);
        assert_eq!(shown, "A dog barks");
        for word in ["A", "dog", "barks"] {
            let i = text.find(word).unwrap();
            let (a, b) = (map[i] as usize, map[i + word.len()] as usize);
            assert_eq!(&shown[a..b], word);
        }
    }

    #[test]
    fn offsets_count_bytes_of_multibyte_text() {
        let text = "из  дома";
        let hit = (text.find("дома").unwrap(), text.len(), 7);
        let got = senses(text, &[sense(0..text.len())], &[hit]);
        let l = &got[0].links[0];
        assert_eq!(
            &got[0].text[l.start as usize..(l.start + l.len) as usize],
            "дома"
        );
    }

    #[test]
    fn hits_go_to_the_sense_that_holds_them_and_blank_senses_are_dropped() {
        let text = "one two\n\nthree four\n";
        let ranges = [sense(0..7), sense(7..9), sense(9..19)];
        let hits = [(0, 3, 1), (4, 7, 2), (9, 14, 3), (15, 19, 4)];
        let got = senses(text, &ranges, &hits);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].text, "one two");
        assert_eq!(got[0].links.len(), 2);
        assert_eq!(got[1].text, "three four");
        assert_eq!(
            got[1].links,
            [
                Link {
                    start: 0,
                    len: 5,
                    node: 3
                },
                Link {
                    start: 6,
                    len: 4,
                    node: 4
                }
            ]
        );
    }
}
