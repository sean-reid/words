use crate::graph::Graph;
use rayon::prelude::*;

/// ForceAtlas2-style layout with Barnes-Hut repulsion over the undirected graph.
pub struct Params {
    pub iterations: usize,
    pub scaling: f32,
    pub gravity: f32,
    pub theta: f32,
    pub seed: u64,
    pub linlog: bool,
    pub tolerance: f32,
    pub verbose: bool,
}

pub fn layout(g: &Graph, edges: &[(u32, u32, f32)], p: &Params) -> Vec<[f32; 2]> {
    let n = g.n();
    let mut mass = vec![1f32; n];
    for &(u, v, _) in edges {
        mass[u as usize] += 1.0;
        mass[v as usize] += 1.0;
    }
    let mut rng = p.seed;
    let mut rand = || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        (rng >> 11) as f32 / (1u64 << 53) as f32
    };
    let r0 = (n as f32).sqrt();
    let mut pos: Vec<[f32; 2]> = (0..n)
        .map(|_| [(rand() - 0.5) * r0, (rand() - 0.5) * r0])
        .collect();
    let mut prev = vec![[0f32; 2]; n];
    let mut speed = 1.0f32;
    for it in 0..p.iterations {
        let tree = QuadTree::build(&pos, &mass);
        let mut force: Vec<[f32; 2]> = (0..n)
            .into_par_iter()
            .map(|i| {
                let mut f = tree.repulse(i, pos[i], mass[i], p.scaling, p.theta);
                let d = (pos[i][0].powi(2) + pos[i][1].powi(2)).sqrt().max(1e-3);
                f[0] -= p.gravity * mass[i] * pos[i][0] / d;
                f[1] -= p.gravity * mass[i] * pos[i][1] / d;
                f
            })
            .collect();
        for &(u, v, w) in edges {
            let (u, v) = (u as usize, v as usize);
            let dx = pos[v][0] - pos[u][0];
            let dy = pos[v][1] - pos[u][1];
            let (fx, fy) = if p.linlog {
                let d = (dx * dx + dy * dy).sqrt().max(1e-6);
                let k = (1.0 + d).ln() / d;
                (dx * k, dy * k)
            } else {
                (dx, dy)
            };
            let (fx, fy) = (fx * w, fy * w);
            force[u][0] += fx;
            force[u][1] += fy;
            force[v][0] -= fx;
            force[v][1] -= fy;
        }
        let (mut swing, mut traction) = (0f32, 0f32);
        for i in 0..n {
            let s =
                ((force[i][0] - prev[i][0]).powi(2) + (force[i][1] - prev[i][1]).powi(2)).sqrt();
            let t = ((force[i][0] + prev[i][0]).powi(2) + (force[i][1] + prev[i][1]).powi(2))
                .sqrt()
                / 2.0;
            swing += mass[i] * s;
            traction += mass[i] * t;
        }
        let target = p.tolerance * traction / swing.max(1e-6);
        speed = (speed + (target - speed).clamp(-0.5 * speed, 0.5 * speed)).max(1e-4);
        pos.par_iter_mut()
            .zip(&force)
            .zip(&prev)
            .zip(&mass)
            .for_each(|(((x, f), pf), m)| {
                let s = ((f[0] - pf[0]).powi(2) + (f[1] - pf[1]).powi(2)).sqrt();
                let _ = m;
                let factor = speed / (1.0 + (speed * s).sqrt());
                x[0] += f[0] * factor;
                x[1] += f[1] * factor;
            });
        prev = force;
        if p.verbose && it % 50 == 0 {
            let r: f32 = pos
                .iter()
                .map(|q| (q[0] * q[0] + q[1] * q[1]).sqrt())
                .sum::<f32>()
                / n as f32;
            eprintln!(
                "  iter {it}: speed {speed:.4} swing {swing:.3e} traction {traction:.3e} mean radius {r:.1}"
            );
        }
    }
    pos
}

struct Cell {
    cx: f32,
    cy: f32,
    half: f32,
    mass: f32,
    mx: f32,
    my: f32,
    child: [u32; 4],
    leaf: u32,
}

const NONE: u32 = u32::MAX;

struct QuadTree {
    cells: Vec<Cell>,
}

impl QuadTree {
    fn build(pos: &[[f32; 2]], mass: &[f32]) -> Self {
        let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
        for p in pos {
            for k in 0..2 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        let half = ((hi[0] - lo[0]).max(hi[1] - lo[1]) / 2.0).max(1.0) * 1.001;
        let root = Cell {
            cx: (lo[0] + hi[0]) / 2.0,
            cy: (lo[1] + hi[1]) / 2.0,
            half,
            mass: 0.0,
            mx: 0.0,
            my: 0.0,
            child: [NONE; 4],
            leaf: NONE,
        };
        let mut t = QuadTree { cells: vec![root] };
        for i in 0..pos.len() {
            t.insert(0, i as u32, pos, mass, 0);
        }
        t
    }

    fn quadrant(c: &Cell, p: [f32; 2]) -> usize {
        (p[0] >= c.cx) as usize + 2 * (p[1] >= c.cy) as usize
    }

    fn insert(&mut self, mut ci: usize, i: u32, pos: &[[f32; 2]], mass: &[f32], mut depth: u32) {
        let p = pos[i as usize];
        let m = mass[i as usize];
        loop {
            let c = &mut self.cells[ci];
            let total = c.mass + m;
            c.mx = (c.mx * c.mass + p[0] * m) / total;
            c.my = (c.my * c.mass + p[1] * m) / total;
            c.mass = total;
            let is_empty_leaf = c.child == [NONE; 4] && c.leaf == NONE && total == m;
            if is_empty_leaf {
                c.leaf = i;
                return;
            }
            if depth > 40 {
                return;
            }
            if c.leaf != NONE {
                let old = c.leaf;
                c.leaf = NONE;
                let q = Self::quadrant(&self.cells[ci], pos[old as usize]);
                let child = self.child_of(ci, q);
                let cc = &mut self.cells[child];
                cc.mass = mass[old as usize];
                cc.mx = pos[old as usize][0];
                cc.my = pos[old as usize][1];
                cc.leaf = old;
            }
            let q = Self::quadrant(&self.cells[ci], p);
            ci = self.child_of(ci, q);
            depth += 1;
        }
    }

    fn child_of(&mut self, ci: usize, q: usize) -> usize {
        if self.cells[ci].child[q] == NONE {
            let c = &self.cells[ci];
            let h = c.half / 2.0;
            let cx = c.cx + if q & 1 == 1 { h } else { -h };
            let cy = c.cy + if q & 2 == 2 { h } else { -h };
            self.cells.push(Cell {
                cx,
                cy,
                half: h,
                mass: 0.0,
                mx: 0.0,
                my: 0.0,
                child: [NONE; 4],
                leaf: NONE,
            });
            let id = (self.cells.len() - 1) as u32;
            self.cells[ci].child[q] = id;
        }
        self.cells[ci].child[q] as usize
    }

    fn repulse(&self, i: usize, p: [f32; 2], m: f32, k: f32, theta: f32) -> [f32; 2] {
        let mut f = [0f32; 2];
        let mut stack = vec![0usize];
        while let Some(ci) = stack.pop() {
            let c = &self.cells[ci];
            if c.mass == 0.0 || c.leaf == i as u32 {
                continue;
            }
            let dx = p[0] - c.mx;
            let dy = p[1] - c.my;
            let d2 = (dx * dx + dy * dy).max(1e-2);
            let is_leaf = c.child == [NONE; 4];
            if is_leaf || (2.0 * c.half) * (2.0 * c.half) < theta * theta * d2 {
                let s = k * m * c.mass / d2;
                f[0] += dx * s;
                f[1] += dy * s;
            } else {
                stack.extend(
                    c.child
                        .iter()
                        .filter(|&&ch| ch != NONE)
                        .map(|&ch| ch as usize),
                );
            }
        }
        f
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::tiny;

    #[test]
    fn barnes_hut_matches_brute_force() {
        let mut seed = 99u64;
        let mut r = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed >> 11) as f32 / (1u64 << 53) as f32
        };
        let pos: Vec<[f32; 2]> = (0..400)
            .map(|_| [r() * 100.0 - 50.0, r() * 100.0 - 50.0])
            .collect();
        let mass: Vec<f32> = (0..400).map(|_| 1.0 + (r() * 5.0).floor()).collect();
        let tree = QuadTree::build(&pos, &mass);
        for i in (0..400).step_by(37) {
            let mut exact = [0f32; 2];
            for j in 0..400 {
                if i != j {
                    let dx = pos[i][0] - pos[j][0];
                    let dy = pos[i][1] - pos[j][1];
                    let s = mass[i] * mass[j] / (dx * dx + dy * dy).max(1e-2);
                    exact[0] += dx * s;
                    exact[1] += dy * s;
                }
            }
            let t0 = tree.repulse(i, pos[i], mass[i], 1.0, 0.0);
            let norm = (exact[0].powi(2) + exact[1].powi(2)).sqrt();
            let err0 = ((t0[0] - exact[0]).powi(2) + (t0[1] - exact[1]).powi(2)).sqrt();
            assert!(
                err0 < 1e-3 * norm.max(1.0),
                "theta 0, node {i}: {t0:?} vs {exact:?}"
            );
            let t1 = tree.repulse(i, pos[i], mass[i], 1.0, 1.0);
            let err1 = ((t1[0] - exact[0]).powi(2) + (t1[1] - exact[1]).powi(2)).sqrt();
            assert!(err1 < 0.15 * norm, "theta 1, node {i}: {t1:?} vs {exact:?}");
        }
    }

    #[test]
    fn separates_two_clusters_joined_by_one_edge() {
        let mut e = Vec::new();
        for base in [0u32, 10] {
            for a in 0..10 {
                for b in 0..10 {
                    if a != b {
                        e.push((base + a, base + b));
                    }
                }
            }
        }
        e.push((0, 10));
        let g = tiny(20, &e);
        let p = Params {
            iterations: 500,
            scaling: 2.0,
            gravity: 1.0,
            theta: 1.2,
            seed: 3,
            linlog: false,
            tolerance: 1.0,
            verbose: false,
        };
        let we: Vec<(u32, u32, f32)> = e.iter().map(|&(u, v)| (u, v, 1.0)).collect();
        let pos = layout(&g, &we, &p);
        let centroid = |r: std::ops::Range<usize>| {
            let k = r.len() as f32;
            r.fold([0f32; 2], |c, i| {
                [c[0] + pos[i][0] / k, c[1] + pos[i][1] / k]
            })
        };
        let (a, b) = (centroid(0..10), centroid(10..20));
        let between = ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt();
        let spread = (1..10)
            .map(|i| ((pos[i][0] - a[0]).powi(2) + (pos[i][1] - a[1]).powi(2)).sqrt())
            .fold(0f32, f32::max);
        assert!(between > 2.0 * spread, "between {between} spread {spread}");
    }
}
