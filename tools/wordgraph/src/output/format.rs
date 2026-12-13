//! Data format v1, the files the web client loads. `src/data/format.ts` decodes them.
//!
//! All integers are little-endian. Each binary file starts with an 8-byte header: a
//! 4-byte magic, then u32 n, the node count. Arrays of 4-byte types start on 4-byte
//! offsets so the client can view them as typed arrays without copying.
//!
//! Node ids are the byte-wise lexicographic order of the headwords (UTF-8).
//! Varints are unsigned LEB128.
//!
//! `words.bin`, magic `WGW1`: a front-coded string table in blocks of 16 words. After
//! the header come u32 block count B and u32 offsets[B+1], the byte offset of each
//! block from the start of the file, the last being the end. A block holds the varint
//! length and bytes of its first word, then for each following word the varint shared
//! prefix length, the varint suffix length, and the suffix bytes.
//!
//! `graph.bin`, magic `WGG1`: after the header, u32 m, the edge count. Then for each
//! node u in id order, the varint out-degree and its sorted out-neighbours as varint
//! deltas, the first taken from 0. An edge u -> v means u is used in v's definition.
//! Only out-adjacency is stored.
//!
//! `layout.bin`, magic `WGL1`: n pairs of u16 (x, y) by id, quantized over the
//! bounding box, padding to 4 bytes, then u32 order[n], node ids by PageRank
//! descending with ties by id.
//!
//! `metrics.bin`, magic `WGM1`: f32 pagerank[n], u32 scc[n] (component id, the core is
//! 0, the rest by descending size), then u8 arrays of n: band (0 core, 1 rest of the
//! kernel, 2 used outside the kernel, 3 never used, 4 unreachable), depth (definitional
//! distance from the kernel, 255 when unreachable), shortest_cycle (0 when none,
//! clamped at 254) and flags (bit 0 kernel, 1 core, 2 grounding set, 3 function word,
//! 4 self-loop).
//!
//! `structure.bin`, magic `WGS1`, written only for dictionaries that separate structural
//! formulae from definitions (the file is listed in `meta.json` when present). After the
//! header, for each node in id order a varint reference count, then per reference a varint
//! tag, `role << 2 | kind`, then by kind: 0 a varint node id; 1 a varint Unicode code point,
//! for a character that is not a headword; 2 a varint byte length and that many UTF-8 bytes,
//! a phrase kept whole; 3 the same, then a second length and string, the title of the book the
//! phrase quotes. Roles: 0 component (從X), 1 phonetic (X聲), 2 reading (讀若X), 3 form (象X
//! the clause itself, not its characters), 4 variant (古文X). A reading is a code point when
//! it is one character and a phrase otherwise.
//!
//! `defs/000.bin`, `defs/001.bin`, ..., magic `WGD1`, written for every dictionary, one file
//! per `defs_shard` consecutive node ids (the `meta.json` field). After the magic come u32 n,
//! the node count of the dictionary, u32 first, the id of the file's first node, and u32 count,
//! the nodes in the file (`defs_shard`, fewer in the last). Then a varint number of parts of
//! speech, each a varint length and UTF-8 bytes. Then for each node in id order a varint sense
//! count, and per sense: a varint part of speech (0 none, else 1 + its index in the table), a
//! varint byte length and the UTF-8 text, a varint link count, and per link a varint gap from
//! the end of the previous link (from 0 for the first), a varint byte length and a varint node
//! id. A link marks a run of the text that gave the edge from that node to this one in
//! graph.bin; function words and the word itself are not linked. Offsets are bytes of the sense
//! text and lie on character boundaries.
//!
//! `meta.json`: format, source id, name, url and licence, the counts and summary statistics,
//! `defs_shard`, `bands` (nodes per band) and `files`, each with its bytes, gzip size and
//! sha256.

use crate::graph::Graph;

pub const BLOCK: usize = 16;

pub struct Metrics {
    pub pagerank: Vec<f32>,
    pub scc: Vec<u32>,
    pub band: Vec<u8>,
    pub depth: Vec<u8>,
    pub shortest_cycle: Vec<u8>,
    pub flags: Vec<u8>,
}

/// What a structural reference points at: a node, or a character that is not a headword.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Item {
    Node(u32),
    Literal(char),
    /// A phrase kept whole, with the title of the book it quotes.
    Text(String, Option<String>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ref {
    pub role: u8,
    pub to: Item,
}

pub fn varint(out: &mut Vec<u8>, mut x: u32) {
    while x >= 0x80 {
        out.push((x as u8) | 0x80);
        x >>= 7;
    }
    out.push(x as u8);
}

pub(super) fn header(magic: &[u8; 4], n: usize) -> Vec<u8> {
    let mut b = magic.to_vec();
    b.extend_from_slice(&(n as u32).to_le_bytes());
    b
}

fn push_u32s(out: &mut Vec<u8>, xs: impl IntoIterator<Item = u32>) {
    for x in xs {
        out.extend_from_slice(&x.to_le_bytes());
    }
}

fn pad4(out: &mut Vec<u8>) {
    while !out.len().is_multiple_of(4) {
        out.push(0);
    }
}

/// `words` must be sorted byte-wise.
pub fn words(words: &[String]) -> Vec<u8> {
    let blocks: Vec<Vec<u8>> = words
        .chunks(BLOCK)
        .map(|chunk| {
            let mut b = Vec::new();
            let mut prev: &[u8] = &[];
            for (i, w) in chunk.iter().map(|w| w.as_bytes()).enumerate() {
                if i == 0 {
                    varint(&mut b, w.len() as u32);
                    b.extend_from_slice(w);
                } else {
                    let shared = prev.iter().zip(w).take_while(|(a, b)| a == b).count();
                    varint(&mut b, shared as u32);
                    varint(&mut b, (w.len() - shared) as u32);
                    b.extend_from_slice(&w[shared..]);
                }
                prev = w;
            }
            b
        })
        .collect();
    let mut out = header(b"WGW1", words.len());
    push_u32s(&mut out, [blocks.len() as u32]);
    let mut at = (out.len() + 4 * (blocks.len() + 1)) as u32;
    let mut offsets = vec![at];
    for b in &blocks {
        at += b.len() as u32;
        offsets.push(at);
    }
    push_u32s(&mut out, offsets);
    for b in &blocks {
        out.extend_from_slice(b);
    }
    out
}

pub fn graph(g: &Graph) -> Vec<u8> {
    let mut out = header(b"WGG1", g.n());
    push_u32s(&mut out, [g.m() as u32]);
    for u in 0..g.n() {
        varint(&mut out, g.out(u).len() as u32);
        let mut prev = 0;
        for &v in g.out(u) {
            varint(&mut out, v - prev);
            prev = v;
        }
    }
    out
}

/// Scales positions onto the full u16 square, x and y independently.
pub fn quantize(pos: &[[f32; 2]]) -> Vec<[u16; 2]> {
    let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
    for p in pos {
        for k in 0..2 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let q = |p: &[f32; 2], k: usize| {
        ((p[k] - lo[k]) / (hi[k] - lo[k]).max(1e-9) * 65535.0).round() as u16
    };
    pos.iter().map(|p| [q(p, 0), q(p, 1)]).collect()
}

pub fn layout(pos: &[[f32; 2]], order: &[u32]) -> Vec<u8> {
    let mut out = header(b"WGL1", pos.len());
    for p in quantize(pos) {
        for q in p {
            out.extend_from_slice(&q.to_le_bytes());
        }
    }
    pad4(&mut out);
    push_u32s(&mut out, order.iter().copied());
    out
}

pub fn metrics(m: &Metrics) -> Vec<u8> {
    let mut out = header(b"WGM1", m.pagerank.len());
    for x in &m.pagerank {
        out.extend_from_slice(&x.to_le_bytes());
    }
    push_u32s(&mut out, m.scc.iter().copied());
    for bytes in [&m.band, &m.depth, &m.shortest_cycle, &m.flags] {
        out.extend_from_slice(bytes);
    }
    out
}

/// One list of references per node, in id order.
pub fn structure(refs: &[Vec<Ref>]) -> Vec<u8> {
    let mut out = header(b"WGS1", refs.len());
    for list in refs {
        varint(&mut out, list.len() as u32);
        for r in list {
            let tag = u32::from(r.role) << 2;
            match &r.to {
                Item::Node(id) => {
                    varint(&mut out, tag);
                    varint(&mut out, *id);
                }
                Item::Literal(c) => {
                    varint(&mut out, tag | 1);
                    varint(&mut out, *c as u32);
                }
                Item::Text(text, note) => {
                    varint(&mut out, tag | if note.is_some() { 3 } else { 2 });
                    for s in std::iter::once(text).chain(note) {
                        varint(&mut out, s.len() as u32);
                        out.extend_from_slice(s.as_bytes());
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_varint(b: &[u8], at: &mut usize) -> u32 {
        let (mut x, mut shift) = (0u32, 0);
        loop {
            let byte = b[*at];
            *at += 1;
            x |= u32::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return x;
            }
            shift += 7;
        }
    }

    fn u32_at(b: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }

    #[test]
    fn varints_round_trip() {
        let xs = [0, 1, 127, 128, 300, 16383, 16384, u32::MAX];
        let mut b = Vec::new();
        for &x in &xs {
            varint(&mut b, x);
        }
        let mut at = 0;
        for &x in &xs {
            assert_eq!(read_varint(&b, &mut at), x);
        }
        assert_eq!(at, b.len());
    }

    fn decode_words(b: &[u8]) -> Vec<String> {
        assert_eq!(&b[..4], b"WGW1");
        let n = u32_at(b, 4) as usize;
        let blocks = u32_at(b, 8) as usize;
        assert_eq!(u32_at(b, 12 + 4 * blocks) as usize, b.len());
        let mut out: Vec<Vec<u8>> = Vec::new();
        for k in 0..blocks {
            let mut at = u32_at(b, 12 + 4 * k) as usize;
            let end = u32_at(b, 16 + 4 * k) as usize;
            let len = read_varint(b, &mut at) as usize;
            out.push(b[at..at + len].to_vec());
            at += len;
            while at < end {
                let shared = read_varint(b, &mut at) as usize;
                let suffix = read_varint(b, &mut at) as usize;
                let mut w = out.last().unwrap()[..shared].to_vec();
                w.extend_from_slice(&b[at..at + suffix]);
                at += suffix;
                out.push(w);
            }
        }
        assert_eq!(out.len(), n);
        out.into_iter()
            .map(|w| String::from_utf8(w).unwrap())
            .collect()
    }

    #[test]
    fn front_coding_round_trips_across_blocks() {
        let mut ws: Vec<String> = (0..70).map(|i| format!("word{i:03}")).collect();
        ws.extend(["zebra".into(), "zéro".into(), "zeta".into()]);
        ws.sort();
        let b = words(&ws);
        assert_eq!(decode_words(&b), ws);
        assert_eq!(u32_at(&b, 8), 5);
        assert!(b.len() < ws.iter().map(|w| w.len() + 1).sum::<usize>() + 40);
    }

    #[test]
    fn graph_deltas_decode_to_the_same_edges() {
        let g = Graph::from_edges(
            ["a", "b", "c", "d"].map(String::from).to_vec(),
            vec![(0, 1), (0, 3), (2, 0), (3, 3)],
            vec![false; 4],
        );
        let b = graph(&g);
        assert_eq!(&b[..4], b"WGG1");
        assert_eq!(u32_at(&b, 4), 4);
        assert_eq!(u32_at(&b, 8), 4);
        let mut at = 12;
        for u in 0..g.n() {
            let deg = read_varint(&b, &mut at);
            let mut prev = 0;
            let mut got = Vec::new();
            for _ in 0..deg {
                prev += read_varint(&b, &mut at);
                got.push(prev);
            }
            assert_eq!(got, g.out(u));
        }
        assert_eq!(at, b.len());
    }

    #[test]
    fn layout_quantizes_and_aligns_the_order_array() {
        let pos = [[-1.0, 0.0], [1.0, 4.0], [0.0, 2.0]];
        let b = layout(&pos, &[1, 2, 0]);
        assert_eq!(&b[..4], b"WGL1");
        let u16_at = |i: usize| u16::from_le_bytes([b[8 + 2 * i], b[9 + 2 * i]]);
        assert_eq!(
            [u16_at(0), u16_at(1), u16_at(2), u16_at(3)],
            [0, 0, 65535, 65535]
        );
        assert_eq!(u16_at(4), 32768);
        assert_eq!(b.len(), 8 + 12 + 12);
        assert_eq!(u32_at(&b, 8 + 12), 1);
    }

    #[test]
    fn layout_pads_to_four_bytes() {
        let mut v = vec![0u8; 6];
        pad4(&mut v);
        assert_eq!(v.len(), 8);
        pad4(&mut v);
        assert_eq!(v.len(), 8);
    }

    #[test]
    fn typed_sections_start_on_four_byte_offsets() {
        let m = Metrics {
            pagerank: vec![0.5, 0.25],
            scc: vec![0, 1],
            band: vec![0, 3],
            depth: vec![0, 255],
            shortest_cycle: vec![2, 0],
            flags: vec![3, 0],
        };
        let b = metrics(&m);
        assert_eq!(b.len(), 8 + 2 * 12);
        assert_eq!(f32::from_le_bytes(b[8..12].try_into().unwrap()), 0.5);
        assert_eq!(u32_at(&b, 8 + 8 + 4), 1);
        assert_eq!(&b[8 + 16..], [0, 3, 0, 255, 2, 0, 3, 0]);
        let w = words(&["a".to_string(), "b".to_string()]);
        assert_eq!(u32_at(&w, 12) % 4, 0);
    }

    fn decode_structure(b: &[u8]) -> Vec<Vec<Ref>> {
        assert_eq!(&b[..4], b"WGS1");
        let n = u32_at(b, 4) as usize;
        let mut at = 8;
        let mut out = Vec::new();
        for _ in 0..n {
            let count = read_varint(b, &mut at);
            let mut list = Vec::new();
            for _ in 0..count {
                let tag = read_varint(b, &mut at);
                let v = read_varint(b, &mut at);
                let string = |len: u32, at: &mut usize| {
                    let s = String::from_utf8(b[*at..*at + len as usize].to_vec()).unwrap();
                    *at += len as usize;
                    s
                };
                let to = match tag & 3 {
                    0 => Item::Node(v),
                    1 => Item::Literal(char::from_u32(v).unwrap()),
                    2 => Item::Text(string(v, &mut at), None),
                    _ => {
                        let text = string(v, &mut at);
                        let len = read_varint(b, &mut at);
                        Item::Text(text, Some(string(len, &mut at)))
                    }
                };
                list.push(Ref {
                    role: (tag >> 2) as u8,
                    to,
                });
            }
            out.push(list);
        }
        assert_eq!(at, b.len());
        out
    }

    #[test]
    fn structure_round_trips_nodes_and_literals() {
        let r = |role, to| Ref { role, to };
        let refs = vec![
            vec![],
            vec![r(0, Item::Node(0)), r(1, Item::Literal('\u{2f800}'))],
            vec![r(4, Item::Node(300)), r(2, Item::Literal('工'))],
            vec![
                r(3, Item::Text("象人褢妊".into(), None)),
                r(2, Item::Text("瓜瓞菶菶".into(), Some("詩".into()))),
            ],
            vec![],
        ];
        let b = structure(&refs);
        assert_eq!(decode_structure(&b), refs);
        assert_eq!(structure(&[vec![], vec![]]), b"WGS1\x02\0\0\0\0\0");
        let text = structure(&[vec![r(3, Item::Text("象".into(), Some("a".into())))]]);
        assert_eq!(&text[8..], [1, 15, 3, 0xe8, 0xb1, 0xa1, 1, b'a']);
    }

    #[test]
    fn the_shuowen_fixture_round_trips_through_the_graph_ids() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/shuowen-mini.tar.gz");
        let s = crate::source::shuowen::parse(&path).unwrap();
        let (g, _) = Graph::build(&s.entries, &[], &crate::language::SHUOWEN);
        let g = g.sorted();
        let refs = crate::output::shuowen_refs(&s);
        let resolved = crate::output::resolve_structure(&s.entries, &refs, &g.words);
        let decoded = decode_structure(&structure(&resolved));
        assert_eq!(decoded, resolved);
        assert_eq!(decoded.len(), g.n());
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        let shown = |at: usize| -> Vec<(u8, String)> {
            decoded[at]
                .iter()
                .map(|r| match &r.to {
                    Item::Node(n) => (r.role, g.words[*n as usize].clone()),
                    Item::Literal(c) => (r.role, format!("literal {c}")),
                    Item::Text(t, n) => (r.role, format!("text {t} {n:?}")),
                })
                .collect()
        };
        assert!(shown(id("玤")).contains(&(2, "text 瓜瓞菶菶 Some(\"詩\")".to_string())));
        assert!(
            shown(id("包"))
                .iter()
                .any(|(r, t)| *r == 3 && t.starts_with("text 象"))
        );
        let got = shown(id("祏"));
        assert!(got.contains(&(0, "literal 示".to_string())), "{got:?}");
        assert!(got.contains(&(1, "literal 石".to_string())), "{got:?}");
        assert!(
            decoded
                .iter()
                .flatten()
                .any(|r| matches!(r.to, Item::Node(_)))
        );
    }
}
