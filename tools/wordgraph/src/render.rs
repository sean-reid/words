use std::io::BufWriter;

/// Renders points as ink density on paper, with `highlight` points in the accent colour.
pub fn png(path: &str, pos: &[[f32; 2]], highlight: &[bool], size: u32) -> anyhow::Result<()> {
    let mut xs: Vec<f32> = pos.iter().map(|p| p[0]).collect();
    let mut ys: Vec<f32> = pos.iter().map(|p| p[1]).collect();
    xs.sort_by(f32::total_cmp);
    ys.sort_by(f32::total_cmp);
    let q = |v: &[f32], f: f32| v[((v.len() - 1) as f32 * f) as usize];
    let (x0, x1, y0, y1) = (q(&xs, 0.002), q(&xs, 0.998), q(&ys, 0.002), q(&ys, 0.998));
    let span = (x1 - x0).max(y1 - y0) * 1.05;
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let s = size as usize;
    let mut ink = vec![0f32; s * s];
    let mut red = vec![0f32; s * s];
    for (i, p) in pos.iter().enumerate() {
        let px = ((p[0] - cx) / span + 0.5) * size as f32;
        let py = ((p[1] - cy) / span + 0.5) * size as f32;
        if px < 0.0 || py < 0.0 || px >= size as f32 || py >= size as f32 {
            continue;
        }
        let k = py as usize * s + px as usize;
        if highlight[i] {
            red[k] += 1.0
        } else {
            ink[k] += 1.0
        }
    }
    let paper = [244f32, 239.0, 230.0];
    let inkc = [27f32, 26.0, 23.0];
    let acc = [179f32, 48.0, 27.0];
    let mut buf = Vec::with_capacity(s * s * 3);
    for k in 0..s * s {
        let a = 1.0 - (-0.9 * ink[k]).exp();
        let b = 1.0 - (-0.9 * red[k]).exp();
        for c in 0..3 {
            let v = paper[c] * (1.0 - a) + inkc[c] * a;
            buf.push((v * (1.0 - b) + acc[c] * b) as u8);
        }
    }
    let w = BufWriter::new(std::fs::File::create(path)?);
    let mut enc = png::Encoder::new(w, size, size);
    enc.set_color(png::ColorType::Rgb);
    enc.write_header()?.write_image_data(&buf)?;
    Ok(())
}
