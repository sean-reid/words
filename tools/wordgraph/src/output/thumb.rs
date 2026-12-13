use std::fmt::Write;

const SIZE: f64 = 1000.0;
const DOTS: usize = 2500;
const DOT: &str = "#7d776b";
const RULE: &str = "#c9c1b1";

fn at(q: u16) -> i32 {
    (f64::from(q) / 65535.0 * SIZE).round() as i32
}

/// A small map of the layout: the `DOTS` highest-ranked words as dots, with one rule at the outer edge of each band but the last.
pub fn svg(xy: &[[u16; 2]], band: &[u8], order: &[u32], bands: usize) -> String {
    let mut edge = vec![0.0f64; bands];
    for (p, &b) in xy.iter().zip(band) {
        let dx = f64::from(at(p[0])) - SIZE / 2.0;
        let dy = f64::from(at(p[1])) - SIZE / 2.0;
        let e = &mut edge[b as usize];
        *e = e.max(dx.hypot(dy));
    }
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {s} {s}\" fill=\"none\">",
        s = SIZE as i32
    );
    let _ = write!(out, "<g stroke=\"{RULE}\" stroke-width=\"3\">");
    for r in &edge[..bands.saturating_sub(1)] {
        let _ = write!(
            out,
            "<circle cx=\"500\" cy=\"500\" r=\"{}\"/>",
            (r + 4.0).round()
        );
    }
    out.push_str("</g>");
    let _ = write!(
        out,
        "<path stroke=\"{DOT}\" stroke-width=\"7\" stroke-linecap=\"round\" d=\""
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
        let s = svg(&xy, &[0, 1, 1], &[2, 0, 1], 2);
        assert!(s.contains("M500 500h0M0 0h0M1000 1000h0"));
        assert_eq!(s.matches("<circle").count(), 1);
    }

    #[test]
    fn stays_under_the_size_budget() {
        let n = 40_000usize;
        let xy: Vec<[u16; 2]> = (0..n)
            .map(|i| [(i * 7919 % 65536) as u16, (i * 104_729 % 65536) as u16])
            .collect();
        let band = vec![1u8; n];
        let order: Vec<u32> = (0..n as u32).collect();
        assert!(svg(&xy, &band, &order, 5).len() < 40 * 1024);
    }
}
