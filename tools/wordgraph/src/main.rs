mod backbone;
mod definitions;
mod embed;
mod esperanto;
mod graph;
mod language;
mod lemma;
mod metrics;
mod output;
mod rings;
mod segment;
mod source;
mod tokenize;

use anyhow::bail;
use std::path::Path;
use std::time::Instant;

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let [_, source, input, outdir] = args.as_slice() else {
        bail!("usage: wordgraph <source> <input> <outdir>");
    };
    let Some(info) = source::SOURCES.iter().find(|s| s.id == source) else {
        let ids: Vec<&str> = source::SOURCES.iter().map(|s| s.id).collect();
        bail!("unknown source {source}; known: {}", ids.join(", "));
    };
    let t = Instant::now();
    let input = Path::new(input);
    let mut structure: Option<Vec<Vec<(u8, output::Named)>>> = None;
    let (entries, forms) = match info.id {
        "webster-1913" => (source::webster::parse(input)?, Vec::new()),
        "johnson-1755" => (source::johnson::parse(input)?, Vec::new()),
        "wordnet" => (source::wordnet::parse(input)?, Vec::new()),
        "wiktionary-en" => source::wiktionary::parse(input, info.lang, false)?,
        "wiktionary-fr" | "wiktionary-de" | "wiktionary-ru" | "wiktionary-nl" | "wiktionary-pl"
        | "wiktionary-cs" | "wiktionary-el" | "wiktionary-simple" | "wiktionary-pt"
        | "wiktionary-es" | "wiktionary-it" | "wiktionary-ja" | "wiktionary-zh"
        | "wiktionary-vi" => source::wiktionary::parse(input, info.lang, true)?,
        "toki-pona" => (source::toki_pona::parse(input)?, Vec::new()),
        "reta-vortaro" => (source::revo::parse(input)?, Vec::new()),
        "shuowen" => {
            let s = source::shuowen::parse(input)?;
            structure = Some(output::shuowen_refs(&s));
            (s.entries, Vec::new())
        }
        other => bail!("no parser for {other}"),
    };
    eprintln!("parse: {} entries in {:.1?}", entries.len(), t.elapsed());
    if entries.is_empty() {
        let hint = match info.id {
            "webster-1913" => "; is it the Gutenberg text of ebook 29765?",
            _ => "",
        };
        bail!("no entries found in {}{hint}", input.display());
    }
    let t = Instant::now();
    eprintln!("language: {}", info.lang.code);
    let (g, report, defs) = graph::Graph::build_with_definitions(&entries, &forms, info.lang);
    let (g, defs) = g.sorted_with(defs);
    eprintln!(
        "graph: {} nodes, {} edges in {:.1?}",
        g.n(),
        g.m(),
        t.elapsed()
    );
    if g.n() < 2 {
        bail!("only {} usable headwords in {}", g.n(), input.display());
    }
    std::fs::create_dir_all(outdir)?;
    let structure = structure.map(|refs| output::resolve_structure(&entries, &refs, &g.words));
    output::run(&g, &report, info, outdir, structure.as_deref(), &defs)
}
