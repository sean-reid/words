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

/// `text` with whitespace runs and the `hidden` byte ranges collapsed to one space and the ends
/// trimmed, and for each byte offset of `text` (and its end) the offset in the result.
fn tidy(text: &str, hidden: &[Range<usize>]) -> (String, Vec<u32>) {
    let mut out = String::with_capacity(text.len());
    let mut map = Vec::with_capacity(text.len() + 1);
    let mut gap = false;
    for (i, c) in text.char_indices() {
        if c.is_whitespace() || hidden.iter().any(|r| r.contains(&i)) {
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

/// The senses of one node. `senses` are ranges of `text` in order, `hidden` the runs of text left
/// out of the display, and `hits` the links found in the whole text in order; a hit goes to the
/// sense that holds it. Label senses are joined, comma-separated, in front of the sense after them.
pub fn senses(
    text: &str,
    senses: &[Sense],
    hidden: &[Range<usize>],
    hits: &[Hit],
) -> Vec<DefSense> {
    let mut next = 0;
    let mut out: Vec<DefSense> = Vec::new();
    let mut label: Option<DefSense> = None;
    for s in senses {
        let Range { start, end } = s.range;
        let local: Vec<Range<usize>> = hidden
            .iter()
            .filter(|r| r.start >= start && r.end <= end)
            .map(|r| r.start - start..r.end - start)
            .collect();
        let (shown, map) = tidy(&text[start..end], &local);
        if shown.is_empty() {
            continue;
        }
        while next < hits.len() && hits[next].0 < start {
            next += 1;
        }
        let mut links = Vec::new();
        for &(from, to, node) in hits[next..].iter().take_while(|h| h.0 < end) {
            if to > end
                || local
                    .iter()
                    .any(|r| from - start < r.end && r.start < to - start)
            {
                continue;
            }
            let (a, b) = (map[from - start], map[to - start]);
            links.push(Link {
                start: a,
                len: b - a,
                node,
            });
        }
        let mut sense = DefSense {
            pos: s.pos.clone(),
            text: shown,
            links,
        };
        if s.label {
            label = Some(match label.take() {
                Some(mut first) => {
                    let lead = first.text.len() as u32 + 2;
                    first.text = format!("{}, {}", first.text, sense.text);
                    first.links.extend(sense.links.into_iter().map(|mut l| {
                        l.start += lead;
                        l
                    }));
                    first
                }
                None => sense,
            });
            continue;
        }
        if let Some(l) = label.take() {
            let lead = l.text.len() as u32 + 2;
            sense.text = format!("{}: {}", l.text, sense.text);
            for link in &mut sense.links {
                link.start += lead;
            }
            sense.links.splice(0..0, l.links);
        }
        out.push(sense);
    }
    out.extend(label);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sense(range: Range<usize>) -> Sense {
        Sense {
            range,
            ..Sense::default()
        }
    }

    #[test]
    fn collapses_whitespace_and_keeps_offsets_on_the_same_characters() {
        let text = "  A   dog\n barks  ";
        let (shown, map) = tidy(text, &[]);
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
        let got = senses(text, &[sense(0..text.len())], &[], &[hit]);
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
        let got = senses(text, &ranges, &[], &hits);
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

    #[test]
    fn hidden_markers_leave_no_gap_and_no_link() {
        let text = "To act: a To go swiftly.";
        let hits = [(8, 9, 9), (13, 15, 4)];
        let marker = 8..9;
        let got = senses(
            text,
            &[sense(0..text.len())],
            std::slice::from_ref(&marker),
            &hits,
        );
        assert_eq!(got[0].text, "To act: To go swiftly.");
        assert_eq!(got[0].links.len(), 1);
        let l = &got[0].links[0];
        assert_eq!(
            &got[0].text[l.start as usize..(l.start + l.len) as usize],
            "go"
        );
    }

    #[test]
    fn a_label_sense_leads_the_sense_after_it() {
        let text = "Athletics\nTo run fast.";
        let ranges = [
            Sense {
                range: 0..9,
                label: true,
                ..Sense::default()
            },
            sense(10..text.len()),
        ];
        let hits = [(0, 9, 1), (13, 16, 2)];
        let got = senses(text, &ranges, &[], &hits);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].text, "Athletics: To run fast.");
        let at = |l: &Link| &got[0].text[l.start as usize..(l.start + l.len) as usize];
        assert_eq!(
            got[0].links.iter().map(at).collect::<Vec<_>>(),
            ["Athletics", "run"]
        );
    }

    #[test]
    fn consecutive_labels_join_in_front_of_the_next_sense() {
        let text = "Athletics\nZool.\nTo run fast.";
        let label = |range| Sense {
            range,
            label: true,
            ..Sense::default()
        };
        let ranges = [label(0..9), label(10..15), sense(16..text.len())];
        let hits = [(0, 9, 1), (10, 15, 2), (19, 22, 3)];
        let got = senses(text, &ranges, &[], &hits);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].text, "Athletics, Zool.: To run fast.");
        let at = |l: &Link| &got[0].text[l.start as usize..(l.start + l.len) as usize];
        assert_eq!(
            got[0].links.iter().map(at).collect::<Vec<_>>(),
            ["Athletics", "Zool.", "run"]
        );
    }

    #[test]
    fn a_hidden_run_inside_multibyte_text_keeps_the_links_beside_it() {
        let text = "дом a окно";
        let hidden = 7..8;
        let hits = [(0, 6, 1), (7, 8, 2), (9, 17, 3)];
        let got = senses(text, &[sense(0..text.len())], &[hidden], &hits);
        assert_eq!(got[0].text, "дом окно");
        let at = |l: &Link| &got[0].text[l.start as usize..(l.start + l.len) as usize];
        assert_eq!(
            got[0].links.iter().map(at).collect::<Vec<_>>(),
            ["дом", "окно"]
        );
    }
}
