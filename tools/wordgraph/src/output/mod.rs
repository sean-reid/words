mod defs;
mod format;
mod structure;
mod summary;
mod thumb;

pub use format::Ref;
pub use structure::{Named, resolve as resolve_structure, shuowen_refs};

use crate::definitions::Definitions;
use crate::graph::{BuildReport, Graph};
use crate::source::Info;
use flate2::{Compression, write::GzEncoder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::time::Instant;

/// The most used words, left out of the layout backbone because they link everything to everything.
const HUBS: usize = 100;

/// The hub count for `n` words: a twentieth of them, at most `HUBS`.
fn hub_count(n: usize) -> usize {
    HUBS.min(n / 20)
}

/// Thumbnail dot width: thicker as the graph shrinks below 2000 words, up to twice the base width.
fn dot_width(n: usize) -> f64 {
    let w = thumb::DOT_WIDTH * (2000.0 / n.max(1) as f64).sqrt();
    (w.clamp(thumb::DOT_WIDTH, 2.0 * thumb::DOT_WIDTH) * 10.0).round() / 10.0
}

fn timed<T>(label: &str, f: impl FnOnce() -> T) -> T {
    let t = Instant::now();
    let r = f();
    eprintln!("{label}: {:.1?}", t.elapsed());
    r
}

fn gz_len(bytes: &[u8]) -> usize {
    let mut e = GzEncoder::new(Vec::new(), Compression::best());
    e.write_all(bytes).unwrap();
    e.finish().unwrap().len()
}

fn write(outdir: &str, name: &str, bytes: &[u8], files: &mut Vec<Value>) -> anyhow::Result<()> {
    std::fs::write(format!("{outdir}/{name}"), bytes)?;
    let sha256: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    files.push(
        json!({ "file": name, "bytes": bytes.len(), "gzip": gz_len(bytes), "sha256": sha256 }),
    );
    Ok(())
}

/// Node ids by PageRank descending, ties by id.
fn rank_order(pagerank: &[f64]) -> Vec<u32> {
    let mut order: Vec<u32> = (0..pagerank.len() as u32).collect();
    order.sort_by(|&a, &b| pagerank[b as usize].total_cmp(&pagerank[a as usize]));
    order
}

/// `g` must have its ids in byte-wise word order. `structure` holds one reference list per node, for
/// sources that have one, and `definitions` the senses of every node.
pub fn run(
    g: &Graph,
    report: &BuildReport,
    info: &Info,
    outdir: &str,
    structure: Option<&[Vec<Ref>]>,
    definitions: &Definitions,
) -> anyhow::Result<()> {
    let n = g.n();
    let a = summary::analyse(g, report, info.lang);
    let backbone = timed("backbone", || {
        crate::backbone::sparsify(g, hub_count(n), 0.5)
    });
    let weights = crate::embed::fuzzy_weights(n, &backbone);
    let params = crate::embed::Params {
        epochs: 400,
        negatives: 5,
        seed: 7,
    };
    let embedding = timed("embed", || crate::embed::embed(n, &weights, &params));
    let pos = crate::rings::rings(&embedding, &a.metrics.band, summary::BANDS, 0.04);

    let mut files = Vec::new();
    write(outdir, "words.bin", &format::words(&g.words), &mut files)?;
    write(outdir, "graph.bin", &format::graph(g), &mut files)?;
    let layout = format::layout(&pos, &rank_order(&a.pagerank));
    write(outdir, "layout.bin", &layout, &mut files)?;
    write(
        outdir,
        "metrics.bin",
        &format::metrics(&a.metrics),
        &mut files,
    )?;

    let svg = thumb::svg(
        &format::quantize(&pos),
        &a.metrics.band,
        &rank_order(&a.pagerank),
        summary::BANDS,
        dot_width(n),
    );
    write(outdir, "thumb.svg", svg.as_bytes(), &mut files)?;
    if let Some(refs) = structure {
        write(
            outdir,
            "structure.bin",
            &format::structure(refs),
            &mut files,
        )?;
    }

    let size = defs::shard_size(definitions);
    std::fs::create_dir_all(format!("{outdir}/defs"))?;
    for (name, bytes) in defs::shards(definitions, size) {
        write(outdir, &name, &bytes, &mut files)?;
    }

    let mut meta = serde_json::Map::new();
    meta.insert("format".into(), json!(1));
    meta.insert("id".into(), json!(info.id));
    meta.insert("name".into(), json!(info.name));
    meta.insert("url".into(), json!(info.url));
    meta.insert("licence".into(), json!(info.licence));
    meta.insert("defs_shard".into(), json!(size));
    meta.extend(a.fields);
    meta.insert("files".into(), Value::Array(files));
    std::fs::write(
        format!("{outdir}/meta.json"),
        serde_json::to_string_pretty(&meta)?,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hubs_and_dots_scale_continuously_and_leave_large_graphs_alone() {
        assert_eq!(hub_count(100), 5);
        assert_eq!(hub_count(101), 5);
        assert_eq!(hub_count(178), 8);
        assert_eq!(hub_count(1999), 99);
        assert_eq!(hub_count(2000), 100);
        assert_eq!(hub_count(90_000), 100);
        assert_eq!(dot_width(100), 14.0);
        assert_eq!(dot_width(101), 14.0);
        assert_eq!(dot_width(1999), 7.0);
        assert_eq!(dot_width(2000), 7.0);
        assert_eq!(dot_width(90_000), 7.0);
        assert!(dot_width(1000) > 7.0 && dot_width(1000) < 14.0);
        assert_eq!(dot_width(178), 14.0);
    }

    #[test]
    fn ranks_descending_with_ties_by_id() {
        assert_eq!(rank_order(&[0.1, 0.4, 0.1, 0.4]), [1, 3, 0, 2]);
    }
}
