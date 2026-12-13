use crate::graph::Graph;

/// Undirected adjacency of mutual definitions: u ~ v when each is used to define the other.
pub fn mutual(g: &Graph) -> Vec<Vec<u32>> {
    (0..g.n())
        .map(|u| {
            let (a, b) = (g.out(u), g.inn(u));
            let (mut i, mut j, mut out) = (0, 0, Vec::new());
            while i < a.len() && j < b.len() {
                match a[i].cmp(&b[j]) {
                    std::cmp::Ordering::Less => i += 1,
                    std::cmp::Ordering::Greater => j += 1,
                    std::cmp::Ordering::Equal => {
                        out.push(a[i]);
                        i += 1;
                        j += 1;
                    }
                }
            }
            out
        })
        .collect()
}

/// Maximal cliques of size at least 3 in the mutual-definition graph (Bron-Kerbosch with pivoting, degeneracy order).
pub fn maximal_cliques(adj: &[Vec<u32>]) -> Vec<Vec<u32>> {
    let n = adj.len();
    let order = degeneracy_order(adj);
    let mut pos = vec![0usize; n];
    for (i, &v) in order.iter().enumerate() {
        pos[v as usize] = i;
    }
    let mut out = Vec::new();
    for &v in &order {
        let nb = &adj[v as usize];
        if nb.len() < 2 {
            continue;
        }
        let p: Vec<u32> = nb
            .iter()
            .copied()
            .filter(|&w| pos[w as usize] > pos[v as usize])
            .collect();
        let x: Vec<u32> = nb
            .iter()
            .copied()
            .filter(|&w| pos[w as usize] < pos[v as usize])
            .collect();
        bron_kerbosch(adj, &mut vec![v], p, x, &mut out);
    }
    out
}

fn bron_kerbosch(
    adj: &[Vec<u32>],
    r: &mut Vec<u32>,
    p: Vec<u32>,
    mut x: Vec<u32>,
    out: &mut Vec<Vec<u32>>,
) {
    if p.is_empty() {
        if x.is_empty() && r.len() >= 3 {
            let mut c = r.clone();
            c.sort_unstable();
            out.push(c);
        }
        return;
    }
    let pivot = p
        .iter()
        .chain(&x)
        .copied()
        .max_by_key(|&u| {
            p.iter()
                .filter(|&&w| adj[u as usize].binary_search(&w).is_ok())
                .count()
        })
        .unwrap();
    let candidates: Vec<u32> = p
        .iter()
        .copied()
        .filter(|&w| adj[pivot as usize].binary_search(&w).is_err())
        .collect();
    let mut p = p;
    for v in candidates {
        let nv = &adj[v as usize];
        let np: Vec<u32> = p
            .iter()
            .copied()
            .filter(|w| nv.binary_search(w).is_ok())
            .collect();
        let nx: Vec<u32> = x
            .iter()
            .copied()
            .filter(|w| nv.binary_search(w).is_ok())
            .collect();
        r.push(v);
        bron_kerbosch(adj, r, np, nx, out);
        r.pop();
        p.retain(|&w| w != v);
        x.push(v);
    }
}

fn degeneracy_order(adj: &[Vec<u32>]) -> Vec<u32> {
    let n = adj.len();
    let mut deg: Vec<usize> = adj.iter().map(Vec::len).collect();
    let maxd = deg.iter().copied().max().unwrap_or(0);
    let mut buckets: Vec<Vec<u32>> = vec![Vec::new(); maxd + 1];
    for (v, &d) in deg.iter().enumerate() {
        buckets[d].push(v as u32);
    }
    let mut done = vec![false; n];
    let mut order = Vec::with_capacity(n);
    let mut d = 0;
    while order.len() < n {
        d = d.min(maxd);
        while buckets[d].is_empty() {
            d += 1;
        }
        let v = buckets[d].pop().unwrap() as usize;
        if done[v] || deg[v] != d {
            continue;
        }
        done[v] = true;
        order.push(v as u32);
        for &w in &adj[v] {
            let w = w as usize;
            if !done[w] {
                deg[w] -= 1;
                buckets[deg[w]].push(w as u32);
            }
        }
        d = d.saturating_sub(1);
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn finds_cliques_of_mutual_definitions() {
        // 0,1,2,3 all mutual; 3,4,5 mutual; 5 -> 6 one-way.
        let mut e = Vec::new();
        for (a, b) in [
            (0, 1),
            (0, 2),
            (0, 3),
            (1, 2),
            (1, 3),
            (2, 3),
            (3, 4),
            (3, 5),
            (4, 5),
        ] {
            e.push((a, b));
            e.push((b, a));
        }
        e.push((5, 6));
        let g = tiny(7, &e);
        let mut c = maximal_cliques(&mutual(&g));
        c.sort();
        assert_eq!(c, vec![vec![0, 1, 2, 3], vec![3, 4, 5]]);
    }
}
