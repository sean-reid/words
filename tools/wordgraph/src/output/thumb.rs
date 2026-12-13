use std::fmt::Write;

const SIZE: f64 = 1000.0;
pub const DOTS: usize = 2500;
pub const DOT_WIDTH: f64 = 7.0;
const DOT: &str = "#7d776b";
const EDGE: i32 = 4;
const RULE: &str = "#c9c1b1";

fn at(q: u16) -> i32 {
    (f64::from(q) / 65535.0 * SIZE).round() as i32
}

/// A small map of the layout: the `DOTS` highest-ranked words as dots, with one ellipse around each band but the last, fitted to the extents of that band's points.
pub fn svg(xy: &[[u16; 2]], band: &[u8], order: &[u32], bands: usize, dot: f64) -> String {
    let mut lo = vec![[i32::MAX; 2]; bands];
    let mut hi = vec![[i32::MIN; 2]; bands];
    for (p, &b) in xy.iter().zip(band) {
        for k in 0..2 {
            let v = at(p[k]);
            lo[b as usize][k] = lo[b as usize][k].min(v);
            hi[b as usize][k] = hi[b as usize][k].max(v);
        }
    }
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {s} {s}\" fill=\"none\">",
        s = SIZE as i32
    );
    let _ = write!(out, "<g stroke=\"{RULE}\" stroke-width=\"3\">");
    for (lo, hi) in lo.iter().zip(&hi).take(bands.saturating_sub(1)) {
        if lo[0] > hi[0] {
            continue;
        }
        let _ = write!(
            out,
            "<ellipse cx=\"{}\" cy=\"{}\" rx=\"{}\" ry=\"{}\"/>",
            (lo[0] + hi[0]) / 2,
            (lo[1] + hi[1]) / 2,
            (hi[0] - lo[0]) / 2 + EDGE,
            (hi[1] - lo[1]) / 2 + EDGE,
        );
    }
    out.push_str("</g>");
    let _ = write!(
        out,
        "<path stroke=\"{DOT}\" stroke-width=\"{dot}\" stroke-linecap=\"round\" d=\""
    );
    for &u in order.iter().take(DOTS) {
        let p = xy[u as usize];
        let _ = write!(out, "M{} {}h0", at(p[0]), at(p[1]));
    }
    out.push_str("\"/></svg>\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_the_top_ranked_dots_and_band_rules() {
        let xy = [[0, 0], [65535, 65535], [32768, 32768]];
        let s = svg(&xy, &[0, 1, 1], &[2, 0, 1], 2, DOT_WIDTH);
        assert!(s.contains("M500 500h0M0 0h0M1000 1000h0"));
        assert_eq!(s.matches("<ellipse").count(), 1);
    }

    #[test]
    fn fits_rules_to_an_off_centre_anisotropic_band() {
        let xy = [[10000, 40000], [20000, 60000], [60000, 5000]];
        let s = svg(&xy, &[0, 0, 1], &[0, 1, 2], 2, DOT_WIDTH);
        assert!(s.contains("<ellipse cx=\"229\" cy=\"763\" rx=\"80\" ry=\"157\"/>"));
    }

    #[test]
    fn stays_under_the_size_budget() {
        let n = 40_000usize;
        let xy: Vec<[u16; 2]> = (0..n)
            .map(|i| [(i * 7919 % 65536) as u16, (i * 104_729 % 65536) as u16])
            .collect();
        let band = vec![1u8; n];
        let order: Vec<u32> = (0..n as u32).collect();
        assert!(svg(&xy, &band, &order, 5, DOT_WIDTH).len() < 40 * 1024);
    }
}
