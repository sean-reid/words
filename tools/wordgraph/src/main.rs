mod backbone;
mod embed;
mod graph;
mod lemma;
mod metrics;
mod output;
mod render;
mod rings;
mod source;
mod stopwords;

use anyhow::{Context, bail};
use std::path::Path;
use std::time::Instant;

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let [_, source, input, outdir] = args.as_slice() else {
        bail!("usage: wordgraph <webster1913|wordnet> <input> <outdir>");
    };
    let t = Instant::now();
    let entries = match source.as_str() {
        "webster1913" => {
            let text =
                std::fs::read_to_string(input).with_context(|| format!("reading {input}"))?;
            source::webster::parse(&text)
        }
        "wordnet" => source::wordnet::parse(Path::new(input))?,
        other => bail!("unknown source {other}"),
    };
    eprintln!("parse: {} entries in {:.1?}", entries.len(), t.elapsed());
    if entries.is_empty() {
        bail!("no entries found in {input}; is it the right input for {source}?");
    }
    let t = Instant::now();
    let (g, report) = graph::Graph::build(&entries);
    eprintln!(
        "graph: {} nodes, {} edges in {:.1?}",
        g.n(),
        g.m(),
        t.elapsed()
    );
    if g.n() < 2 {
        bail!("only {} usable headwords in {input}", g.n());
    }
    std::fs::create_dir_all(outdir)?;
    output::run(&g, &report, outdir)
}
