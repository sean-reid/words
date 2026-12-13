use crate::graph::{BuildReport, Graph};
use crate::metrics::{cliques, components, cycles, grounding, kernel, pagerank};
use crate::{layout, render};
use flate2::{Compression, write::GzEncoder};
use serde_json::json;
use std::io::Write;
use std::time::Instant;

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

fn write(
    outdir: &str,
    name: &str,
    bytes: &[u8],
    sizes: &mut Vec<serde_json::Value>,
) -> anyhow::Result<()> {
    std::fs::write(format!("{outdir}/{name}"), bytes)?;
    sizes.push(json!({ "file": name, "bytes": bytes.len(), "gzip": gz_len(bytes) }));
    Ok(())
}

fn top_by<T: PartialOrd + Copy>(g: &Graph, key: &[T], k: usize) -> Vec<(String, T)> {
    let mut idx: Vec<usize> = (0..g.n()).collect();
    idx.sort_unstable_by(|&a, &b| key[b].partial_cmp(&key[a]).unwrap());
    idx.into_iter()
        .take(k)
        .map(|i| (g.words[i].clone(), key[i]))
        .collect()
}

fn words_of(g: &Graph, ids: &[u32]) -> Vec<String> {
    ids.iter().map(|&i| g.words[i as usize].clone()).collect()
}

pub fn run(g: &Graph, report: &BuildReport, outdir: &str) -> anyhow::Result<()> {
    let n = g.n();
    let indeg: Vec<u32> = (0..n).map(|v| g.inn(v).len() as u32).collect();
    let outdeg: Vec<u32> = (0..n).map(|u| g.out(u).len() as u32).collect();
    let wcc = timed("wcc", || components::weak(g));
    let wsizes = components::sizes(&wcc);
    let scc = timed("scc", || components::strong(g));
    let ssizes = components::sizes(&scc);
    let core_id = (0..ssizes.len()).max_by_key(|&c| ssizes[c]).unwrap() as u32;
    let kern = timed("kernel", || kernel::kernel(g));
    let depth = timed("depth", || kernel::depth(g, &kern));
    let pr = timed("pagerank", || pagerank::pagerank(g, 0.85, 60));
    let two = timed("2-cycles", || cycles::two_cycles(g));
    let three = timed("3-cycles", || cycles::three_cycles(g));
    let girth = timed("shortest cycles", || {
        cycles::shortest_cycle_lengths(g, &scc)
    });
    let mutual = cliques::mutual(g);
    let cl = timed("cliques", || cliques::maximal_cliques(&mutual));
    let (kg, kback) = g.induced(&kern);
    let ground_k = timed("grounding set", || grounding::grounding_set(&kg));
    assert!(grounding::is_acyclic_without(&kg, &ground_k));
    let ground: Vec<u32> = ground_k.iter().map(|&i| kback[i as usize]).collect();

    let longest = (0..n)
        .max_by_key(|&v| (girth[v], std::cmp::Reverse(v)))
        .unwrap();
    let longest_cycle = cycles::shortest_cycle(g, &scc, longest);
    let mut girth_hist = vec![0u32; *girth.iter().max().unwrap_or(&0) as usize + 1];
    for &l in &girth {
        girth_hist[l as usize] += 1;
    }
    let mut clique_hist = std::collections::BTreeMap::<usize, usize>::new();
    for c in &cl {
        *clique_hist.entry(c.len()).or_default() += 1;
    }
    let mut big_cliques = cl.clone();
    big_cliques.sort_by_key(|c| std::cmp::Reverse(c.len()));
    let mut islands: Vec<u32> = (0..wsizes.len() as u32).collect();
    islands.sort_by_key(|&c| std::cmp::Reverse(wsizes[c as usize]));
    let island_examples: Vec<Vec<String>> = islands[1..]
        .iter()
        .filter(|&&c| wsizes[c as usize] > 1)
        .take(10)
        .map(|&c| {
            (0..n)
                .filter(|&u| wcc[u] == c)
                .take(8)
                .map(|u| g.words[u].clone())
                .collect()
        })
        .collect();
    let max_depth = depth.iter().flatten().copied().max().unwrap_or(0);
    let deepest: Vec<String> = (0..n)
        .filter(|&u| depth[u] == Some(max_depth))
        .take(10)
        .map(|u| g.words[u].clone())
        .collect();

    let layout_edges = timed("backbone", || {
        crate::backbone::sparsify(g, hub_cut(), env_f32("EXP", 0.5))
    });
    eprintln!("layout edges: {}", layout_edges.len());
    let params = layout::Params {
        iterations: iterations(),
        scaling: env_f32("SCALING", 2.0),
        gravity: env_f32("GRAVITY", 1.0),
        theta: 1.2,
        seed: 7,
        linlog: std::env::var("LINLOG").is_ok(),
        tolerance: env_f32("TOL", 1.0),
        verbose: true,
    };
    let pos = if std::env::var("FA2").is_ok() {
        timed("layout", || layout::layout(g, &layout_edges, &params))
    } else {
        let w = crate::embed::fuzzy_weights(n, &layout_edges);
        let ep = crate::embed::Params {
            epochs: iterations(),
            negatives: 5,
            seed: 7,
        };
        timed("layout", || crate::embed::embed(n, &w, &ep))
    };
    let core: Vec<bool> = scc.iter().map(|&c| c == core_id).collect();
    let band: Vec<u8> = (0..n)
        .map(|u| {
            if core[u] {
                0
            } else if kern[u] {
                1
            } else if depth[u].is_none() {
                4
            } else if outdeg[u] > 0 {
                2
            } else {
                3
            }
        })
        .collect();
    let pos = if std::env::var("NORINGS").is_ok() {
        pos
    } else {
        crate::rings::rings(&pos, &band, 5, 0.04)
    };
    timed("render", || {
        render::png(&format!("{outdir}/layout.png"), &pos, &core, 2000)
    })?;

    let mut sizes = Vec::new();
    let words_blob = g.words.join("\n");
    write(outdir, "words.txt", words_blob.as_bytes(), &mut sizes)?;
    let mut csr = Vec::new();
    for &x in g.out_off.iter().chain(&g.out_adj) {
        csr.extend_from_slice(&x.to_le_bytes());
    }
    write(outdir, "graph.bin", &csr, &mut sizes)?;
    let mut delta = Vec::new();
    for u in 0..n {
        let mut prev = 0u32;
        varint(&mut delta, g.out(u).len() as u32);
        for &v in g.out(u) {
            varint(&mut delta, v - prev);
            prev = v;
        }
    }
    write(outdir, "graph.varint.bin", &delta, &mut sizes)?;
    let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
    for p in &pos {
        for k in 0..2 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let mut lay = Vec::new();
    for p in &pos {
        for k in 0..2 {
            let q = ((p[k] - lo[k]) / (hi[k] - lo[k]) * 65535.0) as u16;
            lay.extend_from_slice(&q.to_le_bytes());
        }
    }
    write(outdir, "layout.bin", &lay, &mut sizes)?;

    let meta = json!({
        "build": {
            "entries": report.entries,
            "skipped_headwords": report.skipped_headwords,
            "tokens": report.tokens,
            "resolved_tokens": report.resolved_tokens,
            "unresolved_top": report.unresolved_top,
        },
        "nodes": n,
        "edges": g.m(),
        "self_loops": g.self_loop.iter().filter(|&&b| b).count(),
        "never_used": outdeg.iter().filter(|&&d| d == 0).count(),
        "undefined": indeg.iter().filter(|&&d| d == 0).count(),
        "max_outdeg": outdeg.iter().max(),
        "max_indeg": indeg.iter().max(),
        "top_used": top_by(g, &outdeg, 25),
        "top_pagerank": top_by(g, &pr, 25),
        "longest_definitions": top_by(g, &indeg, 10),
        "weak_components": wsizes.len(),
        "giant_component": wsizes.iter().max(),
        "islands": island_examples,
        "strong_components": ssizes.len(),
        "core": ssizes[core_id as usize],
        "nontrivial_sccs": ssizes.iter().filter(|&&s| s > 1).count(),
        "kernel": kern.iter().filter(|&&k| k).count(),
        "grounding_set": ground.len(),
        "grounding_sample": words_of(g, &ground[..ground.len().min(40)]),
        "two_cycles": two.len(),
        "two_cycle_sample": two.iter().take(30).map(|&(a, b)| [g.words[a as usize].clone(), g.words[b as usize].clone()]).collect::<Vec<_>>(),
        "three_cycles": three,
        "shortest_cycle_hist": girth_hist,
        "longest_shortest_cycle": words_of(g, &longest_cycle),
        "cliques": cl.len(),
        "clique_hist": clique_hist,
        "largest_cliques": big_cliques.iter().take(10).map(|c| words_of(g, c)).collect::<Vec<_>>(),
        "max_depth": max_depth,
        "deepest": deepest,
        "unreachable_from_kernel": depth.iter().filter(|d| d.is_none()).count(),
        "files": sizes,
    });
    std::fs::write(
        format!("{outdir}/meta.json"),
        serde_json::to_string_pretty(&meta)?,
    )?;
    Ok(())
}

fn varint(out: &mut Vec<u8>, mut x: u32) {
    while x >= 0x80 {
        out.push((x as u8) | 0x80);
        x >>= 7;
    }
    out.push(x as u8);
}

fn iterations() -> usize {
    std::env::var("ITER")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(300)
}

fn env_f32(k: &str, d: f32) -> f32 {
    std::env::var(k)
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(d)
}

fn hub_cut() -> usize {
    std::env::var("HUBS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(100)
}
