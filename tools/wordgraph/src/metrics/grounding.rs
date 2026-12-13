use crate::graph::Graph;
use std::collections::BinaryHeap;

/// An approximate minimum feedback vertex set: removing these words leaves no definition cycles,
/// so every other word can be reached from them by definitions alone.
pub fn grounding_set(g: &Graph) -> Vec<u32> {
    let mut set = greedy(g);
    prune(g, &mut set);
    set.sort_unstable();
    set
}

fn greedy(g: &Graph) -> Vec<u32> {
    let n = g.n();
    let mut alive = vec![true; n];
    let mut indeg: Vec<u32> = (0..n).map(|v| g.inn(v).len() as u32).collect();
    let mut outdeg: Vec<u32> = (0..n).map(|u| g.out(u).len() as u32).collect();
    let score = |i: u32, o: u32| u64::from(i) * u64::from(o);
    let mut heap: BinaryHeap<(u64, u32)> = (0..n)
        .map(|v| (score(indeg[v], outdeg[v]), v as u32))
        .collect();
    let mut trivial: Vec<usize> = (0..n)
        .filter(|&v| indeg[v] == 0 || outdeg[v] == 0)
        .collect();
    let mut set = Vec::new();

    let remove = |v: usize,
                  alive: &mut [bool],
                  indeg: &mut [u32],
                  outdeg: &mut [u32],
                  heap: &mut BinaryHeap<(u64, u32)>,
                  trivial: &mut Vec<usize>| {
        alive[v] = false;
        for &w in g.out(v) {
            let w = w as usize;
            if alive[w] {
                indeg[w] -= 1;
                if indeg[w] == 0 {
                    trivial.push(w)
                } else {
                    heap.push((score(indeg[w], outdeg[w]), w as u32))
                }
            }
        }
        for &w in g.inn(v) {
            let w = w as usize;
            if alive[w] {
                outdeg[w] -= 1;
                if outdeg[w] == 0 {
                    trivial.push(w)
                } else {
                    heap.push((score(indeg[w], outdeg[w]), w as u32))
                }
            }
        }
    };

    loop {
        while let Some(v) = trivial.pop() {
            if alive[v] {
                remove(
                    v,
                    &mut alive,
                    &mut indeg,
                    &mut outdeg,
                    &mut heap,
                    &mut trivial,
                );
            }
        }
        let Some((s, v)) = heap.pop() else { break };
        let v = v as usize;
        if !alive[v] || s != score(indeg[v], outdeg[v]) {
            continue;
        }
        set.push(v as u32);
        remove(
            v,
            &mut alive,
            &mut indeg,
            &mut outdeg,
            &mut heap,
            &mut trivial,
        );
    }
    set
}

/// Drops members whose removal from the set still leaves the rest acyclic, cheapest-looking first.
fn prune(g: &Graph, set: &mut Vec<u32>) {
    let mut in_set = vec![false; g.n()];
    for &v in set.iter() {
        in_set[v as usize] = true;
    }
    let mut order = set.clone();
    order.sort_unstable_by_key(|&v| g.out(v as usize).len() * g.inn(v as usize).len());
    for v in order {
        in_set[v as usize] = false;
        if on_cycle_without(g, &in_set, v as usize) {
            in_set[v as usize] = true;
        }
    }
    set.retain(|&v| in_set[v as usize]);
}

/// Whether `v` lies on a cycle among the nodes outside the set.
fn on_cycle_without(g: &Graph, in_set: &[bool], v: usize) -> bool {
    let mut seen = vec![false; g.n()];
    let mut stack: Vec<u32> = g
        .out(v)
        .iter()
        .copied()
        .filter(|&w| !in_set[w as usize])
        .collect();
    while let Some(x) = stack.pop() {
        let x = x as usize;
        if x == v {
            return true;
        }
        if seen[x] {
            continue;
        }
        seen[x] = true;
        stack.extend(
            g.out(x)
                .iter()
                .copied()
                .filter(|&w| !in_set[w as usize] && !seen[w as usize]),
        );
    }
    false
}

/// Whether the graph minus `set` has no cycles (Kahn's algorithm).
pub fn is_acyclic_without(g: &Graph, set: &[u32]) -> bool {
    let n = g.n();
    let mut gone = vec![false; n];
    for &v in set {
        gone[v as usize] = true;
    }
    let mut indeg: Vec<u32> = (0..n)
        .map(|v| g.inn(v).iter().filter(|&&u| !gone[u as usize]).count() as u32)
        .collect();
    let mut queue: Vec<usize> = (0..n).filter(|&v| !gone[v] && indeg[v] == 0).collect();
    let mut seen = 0;
    while let Some(u) = queue.pop() {
        seen += 1;
        for &v in g.out(u) {
            let v = v as usize;
            if !gone[v] {
                indeg[v] -= 1;
                if indeg[v] == 0 {
                    queue.push(v);
                }
            }
        }
    }
    seen == n - set.len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn breaks_every_cycle_with_few_words() {
        // Two triangles sharing node 0, plus a 2-cycle 4 <-> 5 and a tail.
        let g = tiny(
            7,
            &[
                (0, 1),
                (1, 2),
                (2, 0),
                (0, 3),
                (3, 6),
                (6, 0),
                (4, 5),
                (5, 4),
                (5, 0),
            ],
        );
        let s = grounding_set(&g);
        assert!(is_acyclic_without(&g, &s));
        assert_eq!(s.len(), 2);
        assert!(s.contains(&0));
    }
}
