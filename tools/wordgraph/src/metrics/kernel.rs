use crate::graph::Graph;
use std::collections::VecDeque;

/// The kernel: what remains after repeatedly removing words that help define no remaining word.
pub fn kernel(g: &Graph) -> Vec<bool> {
    let n = g.n();
    let mut alive = vec![true; n];
    let mut outdeg: Vec<u32> = (0..n).map(|u| g.out(u).len() as u32).collect();
    let mut queue: VecDeque<usize> = (0..n).filter(|&u| outdeg[u] == 0).collect();
    while let Some(v) = queue.pop_front() {
        if !alive[v] {
            continue;
        }
        alive[v] = false;
        for &u in g.inn(v) {
            let u = u as usize;
            outdeg[u] -= 1;
            if outdeg[u] == 0 && alive[u] {
                queue.push_back(u);
            }
        }
    }
    alive
}

/// Definitional distance from the kernel: the fewest definition steps from any kernel word. None when unreachable.
pub fn depth(g: &Graph, kernel: &[bool]) -> Vec<Option<u32>> {
    let mut d = vec![None; g.n()];
    let mut queue = VecDeque::new();
    for (u, &k) in kernel.iter().enumerate() {
        if k {
            d[u] = Some(0);
            queue.push_back(u);
        }
    }
    while let Some(u) = queue.pop_front() {
        let du = d[u].unwrap();
        for &v in g.out(u) {
            if d[v as usize].is_none() {
                d[v as usize] = Some(du + 1);
                queue.push_back(v as usize);
            }
        }
    }
    d
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn strips_to_the_kernel_and_measures_depth() {
        // 0 <-> 1 form a cycle; 1 -> 2 -> 3 hang off it; 4 -> 5 is unreachable from the kernel.
        let g = tiny(6, &[(0, 1), (1, 0), (1, 2), (2, 3), (4, 5)]);
        let k = kernel(&g);
        assert_eq!(k, [true, true, false, false, false, false]);
        let d = depth(&g, &k);
        assert_eq!(d, [Some(0), Some(0), Some(1), Some(2), None, None]);
    }
}
