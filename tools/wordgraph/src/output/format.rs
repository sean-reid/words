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
//! `meta.json`: format, source id, name, url and licence, the counts and summary
//! statistics, `bands` (nodes per band) and `files`, each with its bytes, gzip size and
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

pub fn varint(out: &mut Vec<u8>, mut x: u32) {
    while x >= 0x80 {
        out.push((x as u8) | 0x80);
        x >>= 7;
    }
    out.push(x as u8);
}

fn header(magic: &[u8; 4], n: usize) -> Vec<u8> {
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
}
