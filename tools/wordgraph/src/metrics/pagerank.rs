use crate::graph::Graph;

/// PageRank where rank flows from a defined word to the words its definition uses.
pub fn pagerank(g: &Graph, damping: f64, iterations: usize) -> Vec<f64> {
    let n = g.n();
    let mut pr = vec![1.0 / n as f64; n];
    let indeg: Vec<f64> = (0..n).map(|v| g.inn(v).len() as f64).collect();
    for _ in 0..iterations {
        let dangling: f64 = (0..n).filter(|&v| indeg[v] == 0.0).map(|v| pr[v]).sum();
        let base = (1.0 - damping) / n as f64 + damping * dangling / n as f64;
        let next: Vec<f64> = (0..n)
            .map(|u| {
                base + damping
                    * g.out(u)
                        .iter()
                        .map(|&v| pr[v as usize] / indeg[v as usize])
                        .sum::<f64>()
            })
            .collect();
        pr = next;
    }
    pr
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn the_most_used_word_ranks_highest() {
        let g = tiny(4, &[(0, 1), (0, 2), (0, 3), (1, 2)]);
        let pr = pagerank(&g, 0.85, 50);
        assert!((pr.iter().sum::<f64>() - 1.0).abs() < 1e-9);
        assert!(pr[0] > pr[1] && pr[1] > pr[3]);
    }
}
