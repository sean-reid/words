/// UMAP-style 2D embedding of a weighted neighbour graph: attraction along edges, sampled in proportion to weight,
/// and repulsion from random negative samples, with a linearly decaying learning rate.
pub struct Params {
    pub epochs: usize,
    pub negatives: usize,
    pub seed: u64,
}

const A: f32 = 1.577;
const B: f32 = 0.895;

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 24) as f32
    }
}

/// Normalises each node's edge weights by its strongest edge, then takes the fuzzy union of both directions.
pub fn fuzzy_weights(n: usize, edges: &[(u32, u32, f32)]) -> Vec<(u32, u32, f32)> {
    let mut top = vec![0f32; n];
    for &(u, v, w) in edges {
        top[u as usize] = top[u as usize].max(w);
        top[v as usize] = top[v as usize].max(w);
    }
    edges
        .iter()
        .map(|&(u, v, w)| {
            let a = w / top[u as usize].max(1e-6);
            let b = w / top[v as usize].max(1e-6);
            (u, v, a + b - a * b)
        })
        .collect()
}

pub fn embed(n: usize, edges: &[(u32, u32, f32)], p: &Params) -> Vec<[f32; 2]> {
    let mut rng = Rng(p.seed);
    let mut pos: Vec<[f32; 2]> = (0..n)
        .map(|_| [rng.unit() * 20.0 - 10.0, rng.unit() * 20.0 - 10.0])
        .collect();
    let wmax = edges.iter().map(|e| e.2).fold(0f32, f32::max).max(1e-6);
    let every: Vec<f32> = edges.iter().map(|e| wmax / e.2.max(1e-6)).collect();
    let mut next = every.clone();
    for epoch in 0..p.epochs {
        let alpha = 1.0 - epoch as f32 / p.epochs as f32;
        for (i, &(u, v, _)) in edges.iter().enumerate() {
            if next[i] > epoch as f32 + 1.0 {
                continue;
            }
            next[i] += every[i];
            let (u, v) = (u as usize, v as usize);
            let (dx, dy) = (pos[u][0] - pos[v][0], pos[u][1] - pos[v][1]);
            let d2 = dx * dx + dy * dy;
            if d2 > 0.0 {
                let c = -2.0 * A * B * d2.powf(B - 1.0) / (1.0 + A * d2.powf(B));
                let gx = (c * dx).clamp(-4.0, 4.0) * alpha;
                let gy = (c * dy).clamp(-4.0, 4.0) * alpha;
                pos[u][0] += gx;
                pos[u][1] += gy;
                pos[v][0] -= gx;
                pos[v][1] -= gy;
            }
            for _ in 0..p.negatives {
                let w = (rng.next() % n as u64) as usize;
                if w == u {
                    continue;
                }
                let (dx, dy) = (pos[u][0] - pos[w][0], pos[u][1] - pos[w][1]);
                let d2 = dx * dx + dy * dy;
                let c = 2.0 * B / ((0.001 + d2) * (1.0 + A * d2.powf(B)));
                pos[u][0] += (c * dx).clamp(-4.0, 4.0) * alpha;
                pos[u][1] += (c * dy).clamp(-4.0, 4.0) * alpha;
            }
        }
    }
    pos
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pulls_neighbours_together_and_groups_apart() {
        let mut e = Vec::new();
        for base in [0u32, 10] {
            for a in 0..10 {
                for b in a + 1..10 {
                    e.push((base + a, base + b, 1.0));
                }
            }
        }
        e.push((0, 10, 0.05));
        let pos = embed(
            20,
            &fuzzy_weights(20, &e),
            &Params {
                epochs: 300,
                negatives: 5,
                seed: 5,
            },
        );
        let centroid = |r: std::ops::Range<usize>| {
            let k = r.len() as f32;
            r.fold([0f32; 2], |c, i| {
                [c[0] + pos[i][0] / k, c[1] + pos[i][1] / k]
            })
        };
        let (a, b) = (centroid(0..10), centroid(10..20));
        let between = ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt();
        let spread = (0..10)
            .map(|i| ((pos[i][0] - a[0]).powi(2) + (pos[i][1] - a[1]).powi(2)).sqrt())
            .fold(0f32, f32::max);
        assert!(between > 2.0 * spread, "between {between} spread {spread}");
    }
}
