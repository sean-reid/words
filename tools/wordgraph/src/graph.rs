use crate::definitions::{self, Definitions};
use crate::language::Language;
use crate::lemma::Lemmatizer;
use crate::source::{Entry, Sense};
use std::collections::{HashMap, HashSet};

/// A directed graph in compressed sparse rows both ways. An edge u -> v means u is used in v's definition.
pub struct Graph {
    pub words: Vec<String>,
    pub out_off: Vec<u32>,
    pub out_adj: Vec<u32>,
    pub in_off: Vec<u32>,
    pub in_adj: Vec<u32>,
    pub self_loop: Vec<bool>,
}

pub struct BuildReport {
    pub entries: usize,
    pub skipped_headwords: usize,
    pub tokens: usize,
    pub resolved_tokens: usize,
    pub unresolved_top: Vec<(String, usize)>,
    /// Nodes whose name keeps a capital because a lowercase node of the same word exists.
    pub capitalised_nodes: usize,
    /// Those that appear in some other definition.
    pub capitalised_used: usize,
}

impl Graph {
    pub fn n(&self) -> usize {
        self.words.len()
    }
    pub fn m(&self) -> usize {
        self.out_adj.len()
    }
    pub fn out(&self, u: usize) -> &[u32] {
        &self.out_adj[self.out_off[u] as usize..self.out_off[u + 1] as usize]
    }
    pub fn inn(&self, v: usize) -> &[u32] {
        &self.in_adj[self.in_off[v] as usize..self.in_off[v + 1] as usize]
    }

    pub fn from_edges(
        words: Vec<String>,
        mut edges: Vec<(u32, u32)>,
        self_loop: Vec<bool>,
    ) -> Self {
        let n = words.len();
        edges.sort_unstable();
        edges.dedup();
        let (out_off, out_adj) = csr(n, edges.iter().copied());
        let (in_off, in_adj) = csr(n, edges.iter().map(|&(u, v)| (v, u)));
        Graph {
            words,
            out_off,
            out_adj,
            in_off,
            in_adj,
            self_loop,
        }
    }

    /// The same graph with ids renumbered to the byte-wise order of the words.
    #[cfg(test)]
    pub fn sorted(&self) -> Graph {
        self.sorted_with(Vec::new()).0
    }

    /// `sorted`, renumbering the nodes `defs` link to as well.
    pub fn sorted_with(&self, mut defs: Definitions) -> (Graph, Definitions) {
        let mut order: Vec<u32> = (0..self.n() as u32).collect();
        order.sort_unstable_by(|&a, &b| {
            self.words[a as usize]
                .as_bytes()
                .cmp(self.words[b as usize].as_bytes())
        });
        let mut fwd = vec![0u32; self.n()];
        for (new, &old) in order.iter().enumerate() {
            fwd[old as usize] = new as u32;
        }
        if !defs.is_empty() {
            let mut moved: Definitions = order
                .iter()
                .map(|&o| std::mem::take(&mut defs[o as usize]))
                .collect();
            for link in moved.iter_mut().flatten().flat_map(|s| &mut s.links) {
                link.node = fwd[link.node as usize];
            }
            defs = moved;
        }
        let edges = (0..self.n())
            .flat_map(|u| self.out(u).iter().map(move |&v| (u, v)))
            .map(|(u, v)| (fwd[u], fwd[v as usize]))
            .collect();
        let words = order
            .iter()
            .map(|&o| self.words[o as usize].clone())
            .collect();
        let self_loop = order.iter().map(|&o| self.self_loop[o as usize]).collect();
        (Graph::from_edges(words, edges, self_loop), defs)
    }

    /// `forms` are (form, base) pairs the source lists for its own inflections and variants.
    #[cfg(test)]
    pub fn build(
        entries: &[Entry],
        forms: &[(String, String)],
        lang: &Language,
    ) -> (Graph, BuildReport) {
        let (g, report, _) = Self::build_with_definitions(entries, forms, lang);
        (g, report)
    }

    /// `build`, also returning each node's senses with the links its text makes: a link points at the
    /// node an edge into this one came from, and is left out for a function word or the node itself.
    pub fn build_with_definitions(
        entries: &[Entry],
        forms: &[(String, String)],
        lang: &Language,
    ) -> (Graph, BuildReport, Definitions) {
        let spaced = lang.spaced_headwords();
        let lowercase: HashSet<&str> = entries
            .iter()
            .flat_map(|e| &e.headwords)
            .map(String::as_str)
            .filter(|h| is_headword(h, spaced) && !h.chars().any(char::is_uppercase))
            .collect();
        let mut index: HashMap<String, u32> = HashMap::new();
        let mut words: Vec<String> = Vec::new();
        let mut texts: Vec<String> = Vec::new();
        let mut parts: Vec<Vec<Sense>> = Vec::new();
        let mut hidden: Vec<Vec<std::ops::Range<usize>>> = Vec::new();
        let mut unlinked: Vec<Vec<std::ops::Range<usize>>> = Vec::new();
        let mut skipped = 0;
        for e in entries {
            let usable: Vec<String> = e
                .headwords
                .iter()
                .filter(|h| is_headword(h, spaced))
                .map(|h| fold_case(h, &lowercase, lang.cased && !lang.keep_case))
                .collect();
            skipped += e.headwords.len() - usable.len();
            let Some(primary) = usable.first() else {
                continue;
            };
            let id = *index.entry(primary.clone()).or_insert_with(|| {
                words.push(primary.clone());
                texts.push(String::new());
                parts.push(Vec::new());
                hidden.push(Vec::new());
                unlinked.push(Vec::new());
                (words.len() - 1) as u32
            });
            for v in &usable[1..] {
                index.entry(v.clone()).or_insert(id);
            }
            let t = &mut texts[id as usize];
            let base = t.len();
            parts[id as usize].extend(e.senses.iter().map(|s| Sense {
                pos: s.pos.clone(),
                range: base + s.range.start..base + s.range.end,
                label: s.label,
            }));
            hidden[id as usize].extend(e.hidden.iter().map(|r| base + r.start..base + r.end));
            unlinked[id as usize].extend(e.unlinked.iter().map(|r| base + r.start..base + r.end));
            t.push_str(&e.text);
            t.push('\n');
        }
        if lang.keep_case {
            for (id, w) in words.iter().enumerate() {
                let lower = w.to_lowercase();
                index.entry(lower).or_insert(id as u32);
            }
        }
        let lem = Lemmatizer::new(&index, lang)
            .with_forms(forms)
            .with_usage(texts.iter().map(String::as_str));
        let stop = lang.flags(&words);
        let mut definitions: Definitions = Vec::with_capacity(words.len());
        let mut edges = Vec::new();
        let mut self_loop = vec![false; words.len()];
        let mut unresolved: HashMap<String, usize> = HashMap::new();
        let (mut total, mut resolved) = (0, 0);
        for (v, text) in texts.iter().enumerate() {
            let mut hits = Vec::new();
            let skip = &unlinked[v];
            let mut next = 0;
            for tok in lem.tokens(text) {
                while skip.get(next).is_some_and(|r| r.end <= tok.span.0) {
                    next += 1;
                }
                if skip.get(next).is_some_and(|r| r.start <= tok.span.0) {
                    continue;
                }
                total += 1;
                match lem.resolve(&tok) {
                    Some(u) if u as usize == v => {
                        resolved += 1;
                        self_loop[v] = true;
                    }
                    Some(u) => {
                        resolved += 1;
                        edges.push((u, v as u32));
                        if !stop[u as usize] {
                            hits.push((tok.span.0, tok.span.1, u));
                        }
                    }
                    None => *unresolved.entry(tok.word.to_lowercase()).or_default() += 1,
                }
            }
            definitions.push(definitions::senses(text, &parts[v], &hidden[v], &hits));
        }
        let capitalised: Vec<usize> = (0..words.len())
            .filter(|&u| words[u].chars().any(char::is_uppercase))
            .collect();
        let used: HashSet<u32> = edges.iter().map(|&(u, _)| u).collect();
        let capitalised_used = capitalised
            .iter()
            .filter(|&&u| used.contains(&(u as u32)) || self_loop[u])
            .count();
        let mut top: Vec<_> = unresolved.into_iter().collect();
        top.sort_unstable_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        top.truncate(40);
        let report = BuildReport {
            entries: entries.len(),
            skipped_headwords: skipped,
            tokens: total,
            resolved_tokens: resolved,
            unresolved_top: top,
            capitalised_nodes: capitalised.len(),
            capitalised_used,
        };
        (
            Graph::from_edges(words, edges, self_loop),
            report,
            definitions,
        )
    }
}

/// Letters only, or with `spaced`, letters in words joined by single spaces.
fn is_headword(h: &str, spaced: bool) -> bool {
    if spaced {
        h.split(' ')
            .all(|w| !w.is_empty() && w.chars().all(char::is_alphabetic))
    } else {
        h.chars().all(char::is_alphabetic)
    }
}

/// A capitalised headword is lowercased (when `fold` is set) unless a lowercase entry for the same word exists.
fn fold_case(h: &str, lowercase: &HashSet<&str>, fold: bool) -> String {
    let lower = h.to_lowercase();
    if !fold || lower == h || lowercase.contains(lower.as_str()) {
        h.to_string()
    } else {
        lower
    }
}

fn csr(n: usize, edges: impl Iterator<Item = (u32, u32)> + Clone) -> (Vec<u32>, Vec<u32>) {
    let mut off = vec![0u32; n + 1];
    for (u, _) in edges.clone() {
        off[u as usize + 1] += 1;
    }
    for i in 0..n {
        off[i + 1] += off[i];
    }
    let mut pos = off.clone();
    let mut adj = vec![0u32; off[n] as usize];
    for (u, v) in edges {
        adj[pos[u as usize] as usize] = v;
        pos[u as usize] += 1;
    }
    for u in 0..n {
        adj[off[u] as usize..off[u + 1] as usize].sort_unstable();
    }
    (off, adj)
}

impl Graph {
    /// The subgraph induced by `keep`, with a map from new ids back to old ones.
    pub fn induced(&self, keep: &[bool]) -> (Graph, Vec<u32>) {
        let back: Vec<u32> = (0..self.n() as u32).filter(|&u| keep[u as usize]).collect();
        let mut fwd = vec![u32::MAX; self.n()];
        for (i, &u) in back.iter().enumerate() {
            fwd[u as usize] = i as u32;
        }
        let edges = back
            .iter()
            .flat_map(|&u| {
                self.out(u as usize)
                    .iter()
                    .filter(|&&v| keep[v as usize])
                    .map(move |&v| (u, v))
            })
            .map(|(u, v)| (fwd[u as usize], fwd[v as usize]))
            .collect();
        let words = back
            .iter()
            .map(|&u| self.words[u as usize].clone())
            .collect();
        let self_loop = back.iter().map(|&u| self.self_loop[u as usize]).collect();
        (Graph::from_edges(words, edges, self_loop), back)
    }
}

#[cfg(test)]
pub fn tiny(n: usize, edges: &[(u32, u32)]) -> Graph {
    Graph::from_edges(
        (0..n).map(|i| i.to_string()).collect(),
        edges.to_vec(),
        vec![false; n],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::{ENGLISH, GERMAN};

    #[test]
    fn builds_edges_from_definitions() {
        let entries = vec![
            Entry::new(vec!["dog".into()], "A domestic animal that barks.".into()),
            Entry::new(vec!["animal".into()], "A living thing.".into()),
            Entry::new(vec!["bark".into()], "The sound a dog makes.".into()),
            Entry::new(vec!["a".into()], "An article.".into()),
            Entry::new(vec!["sound".into(), "sounde".into()], "Noise.".into()),
            Entry::new(vec!["a per se".into()], "Nonesuch.".into()),
        ];
        let (g, r) = Graph::build(&entries, &[], &ENGLISH);
        assert_eq!(g.n(), 5);
        assert_eq!(r.skipped_headwords, 1);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap() as u32;
        assert!(g.out(id("animal") as usize).contains(&id("dog")));
        assert!(g.out(id("bark") as usize).contains(&id("dog")));
        assert!(g.out(id("dog") as usize).contains(&id("bark")));
        assert!(g.inn(id("dog") as usize).contains(&id("a")));
        assert!(g.self_loop[id("a") as usize]);
    }

    fn entry(h: &[&str], text: &str) -> Entry {
        Entry::new(h.iter().map(|s| s.to_string()).collect(), text.into())
    }

    #[test]
    fn unlinked_runs_follow_their_entry_when_entries_share_a_headword() {
        let mut first = entry(&["dog"], "A pers. thing.");
        first.unlinked = std::iter::once(2..6).collect();
        let mut second = entry(&["dog"], "Is pers. bark.");
        second.unlinked = std::iter::once(3..7).collect();
        let entries = [
            first,
            second,
            entry(&["pers"], "x"),
            entry(&["thing"], "x"),
            entry(&["bark"], "x"),
        ];
        let (g, _) = Graph::build(&entries, &[], &ENGLISH);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert!(g.out(id("thing")).contains(&(id("dog") as u32)));
        assert!(g.out(id("bark")).contains(&(id("dog") as u32)));
        assert!(g.out(id("pers")).is_empty());
    }

    #[test]
    fn lowercases_a_capitalised_headword_without_a_lowercase_entry() {
        let (g, _) = Graph::build(
            &[entry(&["American"], "Of America."), entry(&["Bob"], "x")],
            &[],
            &ENGLISH,
        );
        assert_eq!(g.words, ["american", "bob"]);
    }

    #[test]
    fn keep_case_stores_the_headword_as_written_and_matches_lowercase_tokens() {
        let entries = [
            entry(&["Haus"], "Ein Gebäude."),
            entry(&["Gebäude"], "Ein haus."),
            entry(&["Sein"], "Das Wesen."),
            entry(&["sein"], "Existieren."),
        ];
        let lang = Language {
            keep_case: true,
            ..GERMAN
        };
        let (g, _) = Graph::build(&entries, &[], &lang);
        assert_eq!(g.words, ["Haus", "Gebäude", "Sein", "sein"]);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert!(g.out(id("Haus")).contains(&(id("Gebäude") as u32)));
        assert!(g.out(id("Gebäude")).contains(&(id("Haus") as u32)));
    }

    #[test]
    fn two_capitalised_headwords_share_an_alias_that_resolves_to_the_lowest_id() {
        let entries = [
            entry(&["Haus"], "Ein Bau."),
            entry(&["HAUS"], "Ein Bau."),
            entry(&["Bau"], "Ein haus."),
        ];
        let lang = Language {
            keep_case: true,
            ..GERMAN
        };
        let (g, _) = Graph::build(&entries, &[], &lang);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert!(g.out(id("Haus")).contains(&(id("Bau") as u32)));
        assert!(!g.out(id("HAUS")).contains(&(id("Bau") as u32)));
    }

    #[test]
    fn an_alias_never_displaces_a_real_lowercase_headword() {
        let entries = [
            entry(&["Sein"], "Ein Wesen."),
            entry(&["sein"], "Ein Verb."),
            entry(&["Wesen"], "Ein sein."),
        ];
        let lang = Language {
            keep_case: true,
            ..GERMAN
        };
        let (g, _) = Graph::build(&entries, &[], &lang);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert!(g.out(id("sein")).contains(&(id("Wesen") as u32)));
        assert!(!g.out(id("Sein")).contains(&(id("Wesen") as u32)));
    }

    #[test]
    fn keeps_capitalised_and_lowercase_headwords_apart() {
        let entries = [
            entry(&["polish"], "To rub until shiny."),
            entry(&["Polish"], "Of Poland."),
            entry(&["Poland"], "A country."),
            entry(&["country"], "A land."),
        ];
        let (g, _) = Graph::build(&entries, &[], &ENGLISH);
        assert_eq!(g.words, ["polish", "Polish", "poland", "country"]);
    }

    #[test]
    fn a_capitalised_token_reaches_the_capitalised_node() {
        let entries = [
            entry(&["polish"], "To rub."),
            entry(&["Polish"], "Of Poland."),
            entry(&["poet"], "A writer, Polish by birth."),
            entry(&["verse"], "Polish it. The polish of a poet."),
        ];
        let (g, r) = Graph::build(&entries, &[], &ENGLISH);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert_eq!(g.out(id("Polish")), [id("poet") as u32]);
        assert_eq!(g.out(id("polish")), [id("verse") as u32]);
        assert_eq!(r.capitalised_nodes, 1);
        assert_eq!(r.capitalised_used, 1);
    }

    #[test]
    fn an_abbreviation_before_a_capital_keeps_the_capitalised_node_reachable() {
        let entries = [
            entry(&["polish"], "To rub."),
            entry(&["Polish"], "Of Poland."),
            entry(&["term"], "A word, e.g. Polish, or Obs. Polish."),
            entry(&["I"], "x"),
            entry(&["i"], "The pronoun."),
            entry(&["say"], "I don't know."),
        ];
        let (g, _) = Graph::build(&entries, &[], &ENGLISH);
        let id = |w: &str| g.words.iter().position(|x| x == w).unwrap();
        assert_eq!(g.out(id("Polish")), [id("term") as u32]);
        assert_eq!(g.out(id("polish")).len(), 0);
        assert_eq!(g.out(id("I")).len(), 0);
        assert_eq!(g.out(id("i")), [id("say") as u32]);
    }

    #[test]
    fn form_pairs_link_a_variant_to_its_headword() {
        let entries = [
            entry(&["color"], "A hue."),
            entry(&["paint"], "Apply colour to a wall."),
        ];
        let forms = [("colour".to_string(), "color".to_string())];
        let (g, _) = Graph::build(&entries, &[], &ENGLISH);
        assert_eq!(g.m(), 0);
        let (g, r) = Graph::build(&entries, &forms, &ENGLISH);
        assert_eq!(g.m(), 1);
        assert_eq!(r.resolved_tokens, 1);
    }

    #[test]
    fn sorting_renumbers_without_changing_edges() {
        let g = Graph::from_edges(
            vec!["pear".into(), "apple".into(), "fig".into()],
            vec![(0, 1), (1, 2), (2, 0)],
            vec![false, true, false],
        );
        let s = g.sorted();
        assert_eq!(s.words, ["apple", "fig", "pear"]);
        assert_eq!(s.out(0), [1]);
        assert_eq!(s.out(1), [2]);
        assert_eq!(s.out(2), [0]);
        assert_eq!(s.inn(0), [2]);
        assert_eq!(s.self_loop, [true, false, false]);
    }

    #[test]
    fn a_form_whose_base_is_not_a_node_does_not_shadow_a_shorter_split() {
        use crate::language::JAPANESE;
        let entries = [
            entry(&["日"], "ひ。"),
            entry(&["本語"], "ことば。"),
            entry(&["例"], "日本語の例。昔日の例。"),
        ];
        let id = |g: &Graph, w: &str| g.words.iter().position(|x| x == w).unwrap();
        let orphan = [("日本".to_string(), "存在しない".to_string())];
        let (g, _) = Graph::build(&entries, &orphan, &JAPANESE);
        assert!(g.out(id(&g, "日")).contains(&(id(&g, "例") as u32)));
        assert!(g.out(id(&g, "本語")).contains(&(id(&g, "例") as u32)));
        let real = [
            ("日本".to_string(), "日".to_string()),
            ("昔日".to_string(), "日".to_string()),
        ];
        let (g, _, defs) = Graph::build_with_definitions(&entries, &real, &JAPANESE);
        let spans: Vec<&str> = defs[id(&g, "例")]
            .iter()
            .flat_map(|s| {
                s.links
                    .iter()
                    .map(|l| &s.text[l.start as usize..(l.start + l.len) as usize])
            })
            .collect();
        assert!(spans.contains(&"昔日") && spans.contains(&"日本"));
        assert!(!spans.contains(&"本語"));
    }
}
