use crate::graph::Graph;
use rayon::prelude::*;

fn has_edge(g: &Graph, u: usize, v: u32) -> bool {
    g.out(u).binary_search(&v).is_ok()
}

/// Mutual definitions: pairs (u, v), u < v, where each is used to define the other.
pub fn two_cycles(g: &Graph) -> Vec<(u32, u32)> {
    (0..g.n())
        .flat_map(|u| {
            g.out(u)
                .iter()
                .filter(move |&&v| v as usize > u)
                .map(move |&v| (u as u32, v))
        })
        .filter(|&(u, v)| has_edge(g, v as usize, u))
        .collect()
}

/// Directed 3-cycles u -> v -> w -> u, each counted once.
pub fn three_cycles(g: &Graph) -> u64 {
    let n = g.n();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_unstable_by_key(|&u| (g.out(u).len() + g.inn(u).len(), u));
    let mut rank = vec![0usize; n];
    for (r, &u) in order.iter().enumerate() {
        rank[u] = r;
    }
    (0..n)
        .into_par_iter()
        .map(|u| {
            let ru = rank[u];
            let back: Vec<u32> = g
                .inn(u)
                .iter()
                .copied()
                .filter(|&w| rank[w as usize] > ru)
                .collect();
            let mut count = 0u64;
            for &v in g.out(u) {
                if rank[v as usize] <= ru {
                    continue;
                }
                let ov = g.out(v as usize);
                if back.len() <= ov.len() {
                    count += back
                        .iter()
                        .filter(|&&w| w != v && ov.binary_search(&w).is_ok())
                        .count() as u64;
                } else {
                    count += ov
                        .iter()
                        .filter(|&&w| {
                            w != v && rank[w as usize] > ru && back.binary_search(&w).is_ok()
                        })
                        .count() as u64;
                }
            }
            count
        })
        .sum()
}

/// Length of the shortest cycle through each node; 0 when the node is on no cycle.
pub fn shortest_cycle_lengths(g: &Graph, scc: &[u32]) -> Vec<u32> {
    let sizes = super::components::sizes(scc);
    (0..g.n())
        .into_par_iter()
        .map_init(
            || (vec![u32::MAX; g.n()], vec![u32::MAX; g.n()], 0u32),
            |(seen, target, stamp), v| {
                if sizes[scc[v] as usize] < 2 {
                    return 0;
                }
                *stamp += 1;
                shortest_cycle_from(g, scc, v, seen, target, *stamp, None)
            },
        )
        .collect()
}

/// One shortest cycle through `v`, as the node sequence starting at `v`.
pub fn shortest_cycle(g: &Graph, scc: &[u32], v: usize) -> Vec<u32> {
    let (mut seen, mut target) = (vec![u32::MAX; g.n()], vec![u32::MAX; g.n()]);
    let mut path = Vec::new();
    shortest_cycle_from(g, scc, v, &mut seen, &mut target, 1, Some(&mut path));
    path
}

fn shortest_cycle_from(
    g: &Graph,
    scc: &[u32],
    v: usize,
    seen: &mut [u32],
    target: &mut [u32],
    stamp: u32,
    mut path: Option<&mut Vec<u32>>,
) -> u32 {
    for &w in g.inn(v) {
        target[w as usize] = stamp;
    }
    let mut parent = std::collections::HashMap::new();
    let mut frontier = vec![v as u32];
    seen[v] = stamp;
    let mut dist = 0;
    while !frontier.is_empty() {
        let mut next = Vec::new();
        for &x in &frontier {
            if target[x as usize] == stamp {
                if let Some(p) = path.as_mut() {
                    let mut cur = x;
                    let mut rev = vec![cur];
                    while cur as usize != v {
                        cur = parent[&cur];
                        rev.push(cur);
                    }
                    rev.reverse();
                    **p = rev;
                }
                return dist + 1;
            }
            for &y in g.out(x as usize) {
                if seen[y as usize] != stamp && scc[y as usize] == scc[v] {
                    seen[y as usize] = stamp;
                    if path.is_some() {
                        parent.insert(y, x);
                    }
                    next.push(y);
                }
            }
        }
        frontier = next;
        dist += 1;
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;
    use crate::metrics::components::strong;

    #[test]
    fn counts_short_cycles() {
        // 0 <-> 1, triangle 2 -> 3 -> 4 -> 2, square 5 -> 6 -> 7 -> 8 -> 5, 9 alone.
        let g = tiny(
            10,
            &[
                (0, 1),
                (1, 0),
                (2, 3),
                (3, 4),
                (4, 2),
                (5, 6),
                (6, 7),
                (7, 8),
                (8, 5),
                (1, 9),
            ],
        );
        assert_eq!(two_cycles(&g), vec![(0, 1)]);
        assert_eq!(three_cycles(&g), 1);
        let scc = strong(&g);
        assert_eq!(
            shortest_cycle_lengths(&g, &scc),
            vec![2, 2, 3, 3, 3, 4, 4, 4, 4, 0]
        );
        assert_eq!(shortest_cycle(&g, &scc, 6), vec![6, 7, 8, 5]);
    }

    #[test]
    fn three_cycles_ignore_two_cycles_and_count_each_once() {
        let g = tiny(3, &[(0, 1), (1, 0), (1, 2), (2, 0), (0, 2), (2, 1)]);
        assert_eq!(three_cycles(&g), 2);
    }
}
