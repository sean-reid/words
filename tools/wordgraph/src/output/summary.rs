use super::format::Metrics;
use super::timed;
use crate::graph::{BuildReport, Graph};
use crate::language::Language;
use crate::metrics::{cliques, components, cycles, grounding, kernel, pagerank};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

pub const BANDS: usize = 5;

pub struct Analysis {
    pub fields: Map<String, Value>,
    pub metrics: Metrics,
    pub pagerank: Vec<f64>,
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

fn pairs_of(g: &Graph, ps: impl Iterator<Item = (u32, u32)>) -> Vec<[String; 2]> {
    ps.map(|(a, b)| [g.words[a as usize].clone(), g.words[b as usize].clone()])
        .collect()
}

fn histogram(sets: &[Vec<u32>]) -> BTreeMap<usize, usize> {
    let mut h = BTreeMap::new();
    for c in sets {
        *h.entry(c.len()).or_default() += 1;
    }
    h
}

fn longest_first(mut sets: Vec<Vec<u32>>) -> Vec<Vec<u32>> {
    sets.sort_by_key(|c| std::cmp::Reverse(c.len()));
    sets
}

/// Renumbers components so the largest is 0 and the rest follow by descending size.
fn renumber(scc: &[u32], sizes: &[u32]) -> (Vec<u32>, usize) {
    let mut order: Vec<u32> = (0..sizes.len() as u32).collect();
    order.sort_by_key(|&c| std::cmp::Reverse(sizes[c as usize]));
    let mut to = vec![0u32; sizes.len()];
    for (new, &old) in order.iter().enumerate() {
        to[old as usize] = new as u32;
    }
    let core_size = sizes[order[0] as usize] as usize;
    (scc.iter().map(|&c| to[c as usize]).collect(), core_size)
}

pub fn analyse(g: &Graph, report: &BuildReport, lang: &Language) -> Analysis {
    let n = g.n();
    let indeg: Vec<u32> = (0..n).map(|v| g.inn(v).len() as u32).collect();
    let outdeg: Vec<u32> = (0..n).map(|u| g.out(u).len() as u32).collect();
    let wcc = timed("wcc", || components::weak(g));
    let wsizes = components::sizes(&wcc);
    let scc_raw = timed("scc", || components::strong(g));
    let ssizes = components::sizes(&scc_raw);
    let (scc, core_size) = renumber(&scc_raw, &ssizes);
    let kern = timed("kernel", || kernel::kernel(g));
    let depth = timed("depth", || kernel::depth(g, &kern));
    let pr = timed("pagerank", || pagerank::pagerank(g, 0.85, 60));
    let two = timed("2-cycles", || cycles::two_cycles(g));
    let three = timed("3-cycles", || cycles::three_cycles(g));
    let girth = timed("shortest cycles", || {
        cycles::shortest_cycle_lengths(g, &scc)
    });
    let cl = timed("cliques", || cliques::maximal_cliques(&cliques::mutual(g)));
    let (kg, kback) = g.induced(&kern);
    let ground_k = timed("grounding set", || grounding::grounding_set(&kg));
    assert!(grounding::is_acyclic_without(&kg, &ground_k));
    let ground: Vec<u32> = ground_k.iter().map(|&i| kback[i as usize]).collect();
    let mut in_ground = vec![false; n];
    for &u in &ground {
        in_ground[u as usize] = true;
    }

    let stop = lang.flags(&g.words);
    let content: Vec<bool> = stop.iter().map(|&s| !s).collect();
    let (cg, _) = g.induced(&content);
    let c_outdeg: Vec<u32> = (0..cg.n()).map(|u| cg.out(u).len() as u32).collect();
    let mut c_two = cycles::two_cycles(&cg);
    let c_cl = timed("content cliques", || {
        cliques::maximal_cliques(&cliques::mutual(&cg))
    });
    c_two.sort_by_key(|&(a, b)| std::cmp::Reverse(c_outdeg[a as usize].min(c_outdeg[b as usize])));
    let longest = (0..n)
        .max_by_key(|&v| (girth[v], std::cmp::Reverse(v)))
        .unwrap();
    let longest_cycle = cycles::shortest_cycle(g, &scc, longest);
    let mut girth_hist = vec![0u32; *girth.iter().max().unwrap_or(&0) as usize + 1];
    for &l in &girth {
        girth_hist[l as usize] += 1;
    }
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

    let band: Vec<u8> = (0..n)
        .map(|u| {
            if scc[u] == 0 {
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
    let mut band_counts = vec![0usize; BANDS];
    for &b in &band {
        band_counts[b as usize] += 1;
    }
    let flags: Vec<u8> = (0..n)
        .map(|u| {
            u8::from(kern[u])
                | u8::from(scc[u] == 0) << 1
                | u8::from(in_ground[u]) << 2
                | u8::from(stop[u]) << 3
                | u8::from(g.self_loop[u]) << 4
        })
        .collect();

    let Value::Object(fields) = json!({
        "build": {
            "entries": report.entries,
            "skipped_headwords": report.skipped_headwords,
            "tokens": report.tokens,
            "resolved_tokens": report.resolved_tokens,
            "unresolved_top": report.unresolved_top,
            "capitalised_nodes": report.capitalised_nodes,
            "capitalised_used": report.capitalised_used,
        },
        "nodes": n,
        "edges": g.m(),
        "bands": band_counts,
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
        "core": core_size,
        "nontrivial_sccs": ssizes.iter().filter(|&&s| s > 1).count(),
        "kernel": kern.iter().filter(|&&k| k).count(),
        "grounding_set": ground.len(),
        "grounding_sample": words_of(g, &ground[..ground.len().min(40)]),
        "two_cycles": two.len(),
        "two_cycle_sample": pairs_of(g, two.iter().copied().take(30)),
        "three_cycles": three,
        "shortest_cycle_hist": girth_hist,
        "longest_shortest_cycle": words_of(g, &longest_cycle),
        "cliques": cl.len(),
        "clique_hist": histogram(&cl),
        "largest_cliques": longest_first(cl).iter().take(10).map(|c| words_of(g, c)).collect::<Vec<_>>(),
        "function_words": stop.iter().filter(|&&s| s).count(),
        "content": {
            "top_used": top_by(&cg, &c_outdeg, 25),
            "two_cycles": c_two.len(),
            "two_cycle_top": pairs_of(&cg, c_two.iter().copied().take(30)),
            "cliques": c_cl.len(),
            "clique_hist": histogram(&c_cl),
            "largest_cliques": longest_first(c_cl).iter().take(15).map(|c| words_of(&cg, c)).collect::<Vec<_>>(),
        },
        "max_depth": max_depth,
        "deepest": deepest,
        "unreachable_from_kernel": depth.iter().filter(|d| d.is_none()).count(),
    }) else {
        unreachable!()
    };

    let metrics = Metrics {
        pagerank: pr.iter().map(|&p| p as f32).collect(),
        scc,
        band,
        depth: depth
            .iter()
            .map(|d| d.map_or(255, |d| d.min(254) as u8))
            .collect(),
        shortest_cycle: girth.iter().map(|&l| l.min(254) as u8).collect(),
        flags,
    };
    Analysis {
        fields,
        metrics,
        pagerank: pr,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    fn report() -> BuildReport {
        BuildReport {
            entries: 0,
            skipped_headwords: 0,
            tokens: 0,
            resolved_tokens: 0,
            unresolved_top: vec![],
            capitalised_nodes: 0,
            capitalised_used: 0,
        }
    }

    #[test]
    fn core_is_component_zero_and_bands_follow() {
        let mut g = tiny(7, &[(0, 1), (1, 2), (2, 0), (3, 4), (4, 3), (1, 5)]);
        g.self_loop[6] = true;
        let a = analyse(&g, &report(), &crate::language::ENGLISH);
        let m = &a.metrics;
        assert_eq!(&m.scc[..3], [0, 0, 0]);
        assert_eq!(m.scc[3], m.scc[4]);
        assert_eq!(m.band[0], 0);
        assert_eq!(m.flags[0] & 0b11, 0b11);
        assert_eq!(m.flags[6] >> 4, 1);
        assert_eq!(m.shortest_cycle[0], 3);
        assert_eq!(m.shortest_cycle[3], 2);
        assert_eq!(m.shortest_cycle[5], 0);
        assert_eq!(m.depth[5], 1);
    }
}
