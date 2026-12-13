use crate::graph::Graph;
use rayon::prelude::*;

/// Local sparsification by closed-neighbourhood overlap: each word keeps its ceil(deg^exponent) neighbours with the
/// highest Jaccard similarity, ignoring direction and the `hubs` most used words. Returns weighted edges u < v.
pub fn sparsify(g: &Graph, hubs: usize, exponent: f32) -> Vec<(u32, u32, f32)> {
    let n = g.n();
    let mut by_use: Vec<usize> = (0..n).collect();
    by_use.sort_by_key(|&u| std::cmp::Reverse(g.out(u).len()));
    let mut hub = vec![false; n];
    for &u in by_use.iter().take(hubs) {
        hub[u] = true;
    }
    let nb: Vec<Vec<u32>> = (0..n)
        .into_par_iter()
        .map(|u| {
            if hub[u] {
                return Vec::new();
            }
            let mut s: Vec<u32> = g
                .out(u)
                .iter()
                .chain(g.inn(u))
                .copied()
                .filter(|&w| !hub[w as usize] && w as usize != u)
                .chain(std::iter::once(u as u32))
                .collect();
            s.sort_unstable();
            s.dedup();
            s
        })
        .collect();
    let mut edges: Vec<(u32, u32, f32)> = (0..n)
        .into_par_iter()
        .flat_map_iter(|v| {
            let mut sims: Vec<(f32, u32)> = nb[v]
                .iter()
                .filter(|&&u| u as usize != v)
                .map(|&u| (jaccard(&nb[v], &nb[u as usize]), u))
                .collect();
            sims.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
            let k = ((nb[v].len().saturating_sub(1) as f32).powf(exponent).ceil() as usize).max(1);
            sims.into_iter().take(k).map(move |(s, u)| {
                let (a, b) = if (v as u32) < u {
                    (v as u32, u)
                } else {
                    (u, v as u32)
                };
                (a, b, s)
            })
        })
        .collect();
    edges.sort_unstable_by_key(|e| (e.0, e.1));
    edges.dedup_by(|a, b| a.0 == b.0 && a.1 == b.1);
    edges
}

fn jaccard(a: &[u32], b: &[u32]) -> f32 {
    let (mut i, mut j, mut both) = (0, 0, 0usize);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                both += 1;
                i += 1;
                j += 1;
            }
        }
    }
    let union = a.len() + b.len() - both;
    if union == 0 {
        0.0
    } else {
        both as f32 / union as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn keeps_edges_inside_dense_groups_over_bridges() {
        // Two 4-cliques joined by the bridge 3 - 4; with one kept edge per node the bridge goes.
        let mut e = Vec::new();
        for base in [0u32, 4] {
            for a in 0..4 {
                for b in 0..4 {
                    if a != b {
                        e.push((base + a, base + b));
                    }
                }
            }
        }
        e.push((3, 4));
        let g = tiny(8, &e);
        let kept = sparsify(&g, 0, 0.0);
        assert!(!kept.iter().any(|&(a, b, _)| (a, b) == (3, 4)));
        assert!(kept.iter().all(|&(_, _, s)| s > 0.0));
    }

    #[test]
    fn a_lone_pair_keeps_a_weighted_edge() {
        let g = tiny(2, &[(0, 1)]);
        let kept = sparsify(&g, 0, 0.5);
        assert_eq!(kept.len(), 1);
        assert!(kept[0].2 > 0.0);
        assert!(kept.iter().all(|&(a, b, _)| a < b));
    }

    #[test]
    fn hubs_and_isolated_words_get_no_edges() {
        // 0 is used by every other word; 5 stands alone.
        let g = tiny(6, &[(0, 1), (0, 2), (0, 3), (0, 4), (1, 2), (3, 4), (2, 0)]);
        let kept = sparsify(&g, 1, 0.5);
        assert!(!kept.is_empty());
        assert!(
            kept.iter()
                .all(|&(a, b, _)| a != 0 && b != 0 && a != 5 && b != 5 && a < b)
        );
    }

    #[test]
    fn jaccard_of_sorted_sets() {
        assert_eq!(jaccard(&[1, 2, 3], &[2, 3, 4]), 0.5);
        assert_eq!(jaccard(&[], &[]), 0.0);
    }
}
