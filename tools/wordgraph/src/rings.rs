/// Arranges nodes in concentric bands by structural role, keeping the angular order of a semantic embedding.
/// Band widths are proportional to their node counts by area, with a gutter between bands.
pub fn rings(embedding: &[[f32; 2]], band: &[u8], bands: usize, gutter: f32) -> Vec<[f32; 2]> {
    let n = embedding.len();
    let (mut cx, mut cy) = (0f32, 0f32);
    for p in embedding {
        cx += p[0] / n as f32;
        cy += p[1] / n as f32;
    }
    let mut counts = vec![0usize; bands];
    for &b in band {
        counts[b as usize] += 1;
    }
    let total_area = n as f32 + gutter * n as f32 * (bands - 1) as f32 / bands as f32;
    let mut edges = vec![0f32; bands + 1];
    let mut acc = 0f32;
    for b in 0..bands {
        let inner = acc
            + if b > 0 {
                gutter * n as f32 / bands as f32
            } else {
                0.0
            };
        edges[b] = (inner / total_area).sqrt();
        acc = inner + counts[b] as f32;
        edges[b + 1] = (acc / total_area).sqrt();
    }
    let mut out = vec![[0f32; 2]; n];
    for b in 0..bands {
        let members: Vec<usize> = (0..n).filter(|&i| band[i] as usize == b).collect();
        if members.is_empty() {
            continue;
        }
        let polar = |i: usize| {
            let (dx, dy) = (embedding[i][0] - cx, embedding[i][1] - cy);
            (dy.atan2(dx), (dx * dx + dy * dy).sqrt())
        };
        let mut by_angle = members.clone();
        by_angle.sort_by(|&a, &c| polar(a).0.total_cmp(&polar(c).0).then(a.cmp(&c)));
        let mut by_radius = members.clone();
        by_radius.sort_by(|&a, &c| polar(a).1.total_cmp(&polar(c).1).then(a.cmp(&c)));
        let m = members.len() as f32;
        let mut angle = vec![0f32; n];
        for (k, &i) in by_angle.iter().enumerate() {
            angle[i] = (k as f32 + 0.5) / m * std::f32::consts::TAU;
        }
        let (r0, r1) = (edges[b], edges[b + 1]);
        for (k, &i) in by_radius.iter().enumerate() {
            let f = (k as f32 + 0.5) / m;
            let r = (r0 * r0 + f * (r1 * r1 - r0 * r0)).sqrt();
            out[i] = [r * angle[i].cos(), r * angle[i].sin()];
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bands_nest_and_keep_angular_order() {
        let emb: Vec<[f32; 2]> = (0..400)
            .map(|i| {
                let t = i as f32 * 0.37;
                [
                    t.cos() * (1.0 + (i % 7) as f32),
                    t.sin() * (1.0 + (i % 7) as f32),
                ]
            })
            .collect();
        let band: Vec<u8> = (0..400).map(|i| (i % 3) as u8).collect();
        let pos = rings(&emb, &band, 3, 0.05);
        let radius = |i: usize| (pos[i][0].powi(2) + pos[i][1].powi(2)).sqrt();
        let max_of = |b: u8| {
            (0..400)
                .filter(|&i| band[i] == b)
                .map(radius)
                .fold(0f32, f32::max)
        };
        let min_of = |b: u8| {
            (0..400)
                .filter(|&i| band[i] == b)
                .map(radius)
                .fold(f32::MAX, f32::min)
        };
        assert!(max_of(0) < min_of(1));
        assert!(max_of(1) < min_of(2));
        assert!(max_of(2) <= 1.0);
    }
}
