use crate::graph::Graph;

/// Weakly connected component id per node, ids ordered by first appearance.
pub fn weak(g: &Graph) -> Vec<u32> {
    let n = g.n();
    let mut parent: Vec<u32> = (0..n as u32).collect();
    fn find(p: &mut [u32], mut x: u32) -> u32 {
        while p[x as usize] != x {
            p[x as usize] = p[p[x as usize] as usize];
            x = p[x as usize];
        }
        x
    }
    for u in 0..n {
        for &v in g.out(u) {
            let (a, b) = (find(&mut parent, u as u32), find(&mut parent, v));
            if a != b {
                parent[a.max(b) as usize] = a.min(b);
            }
        }
    }
    relabel((0..n).map(|u| find(&mut parent, u as u32)).collect())
}

/// Strongly connected component id per node (iterative Tarjan).
pub fn strong(g: &Graph) -> Vec<u32> {
    let n = g.n();
    const UNSEEN: u32 = u32::MAX;
    let mut index = vec![UNSEEN; n];
    let mut low = vec![0u32; n];
    let mut on_stack = vec![false; n];
    let mut stack = Vec::new();
    let mut comp = vec![UNSEEN; n];
    let mut next_index = 0u32;
    let mut next_comp = 0u32;
    let mut call: Vec<(u32, u32)> = Vec::new();
    for root in 0..n {
        if index[root] != UNSEEN {
            continue;
        }
        call.push((root as u32, 0));
        while let Some(&mut (v, ref mut i)) = call.last_mut() {
            let v = v as usize;
            if *i == 0 && index[v] == UNSEEN {
                index[v] = next_index;
                low[v] = next_index;
                next_index += 1;
                stack.push(v as u32);
                on_stack[v] = true;
            }
            let out = g.out(v);
            if (*i as usize) < out.len() {
                let w = out[*i as usize] as usize;
                *i += 1;
                if index[w] == UNSEEN {
                    call.push((w as u32, 0));
                } else if on_stack[w] {
                    low[v] = low[v].min(index[w]);
                }
                continue;
            }
            call.pop();
            if let Some(&(p, _)) = call.last() {
                low[p as usize] = low[p as usize].min(low[v]);
            }
            if low[v] == index[v] {
                loop {
                    let w = stack.pop().unwrap() as usize;
                    on_stack[w] = false;
                    comp[w] = next_comp;
                    if w == v {
                        break;
                    }
                }
                next_comp += 1;
            }
        }
    }
    relabel(comp)
}

fn relabel(ids: Vec<u32>) -> Vec<u32> {
    let mut map = std::collections::HashMap::new();
    ids.iter()
        .map(|&c| {
            let k = map.len() as u32;
            *map.entry(c).or_insert(k)
        })
        .collect()
}

/// Component sizes indexed by id.
pub fn sizes(ids: &[u32]) -> Vec<u32> {
    let mut s = vec![0u32; ids.iter().max().map_or(0, |&m| m as usize + 1)];
    for &c in ids {
        s[c as usize] += 1;
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn finds_weak_and_strong_components() {
        let g = tiny(6, &[(0, 1), (1, 2), (2, 0), (2, 3), (4, 5)]);
        let w = weak(&g);
        assert_eq!(w[0], w[3]);
        assert_ne!(w[0], w[4]);
        assert_eq!(w[4], w[5]);
        let s = strong(&g);
        assert_eq!(s[0], s[1]);
        assert_eq!(s[1], s[2]);
        assert_ne!(s[2], s[3]);
        assert_eq!(sizes(&s).iter().filter(|&&x| x == 3).count(), 1);
    }
}
