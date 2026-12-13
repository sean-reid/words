use super::format::{Item, Ref};
use crate::source::Entry;
use std::collections::HashMap;

/// What a structural clause names: a character, or a phrase kept whole with the book it quotes.
#[derive(Clone)]
pub enum Named {
    Char(char),
    Text(String, Option<String>),
}

/// Each Shuowen entry's references and phrases as (role, name) pairs.
pub fn shuowen_refs(s: &crate::source::shuowen::Shuowen) -> Vec<Vec<(u8, Named)>> {
    s.structure
        .iter()
        .zip(&s.texts)
        .map(|(refs, texts)| {
            let chars = refs.iter().map(|r| (r.role.code(), Named::Char(r.ch)));
            let phrases = texts
                .iter()
                .map(|t| (t.role.code(), Named::Text(t.text.clone(), t.note.clone())));
            chars.chain(phrases).collect()
        })
        .collect()
}

/// Per node of `words`, the references of the entries that landed on it. `refs[i]` holds the (role,
/// character) pairs of `entries[i]`. A character names the node of a headword or variant spelling,
/// and stays literal otherwise. A node's reference to itself is dropped.
pub fn resolve(entries: &[Entry], refs: &[Vec<(u8, Named)>], words: &[String]) -> Vec<Vec<Ref>> {
    let mut node: HashMap<&str, u32> = words
        .iter()
        .enumerate()
        .map(|(i, w)| (w.as_str(), i as u32))
        .collect();
    for e in entries {
        if let Some(&id) = node.get(e.headwords[0].as_str()) {
            for v in &e.headwords[1..] {
                node.entry(v.as_str()).or_insert(id);
            }
        }
    }
    let mut out: Vec<Vec<Ref>> = vec![Vec::new(); words.len()];
    let mut buf = [0u8; 4];
    for (e, list) in entries.iter().zip(refs) {
        let Some(&me) = node.get(e.headwords[0].as_str()) else {
            continue;
        };
        for (role, named) in list {
            let role = *role;
            let to = match named {
                Named::Text(text, note) => Item::Text(text.clone(), note.clone()),
                Named::Char(ch) => match node.get(&*ch.encode_utf8(&mut buf)) {
                    Some(&id) if id == me => continue,
                    Some(&id) => Item::Node(id),
                    None => Item::Literal(*ch),
                },
            };
            let r = Ref { role, to };
            if !out[me as usize].contains(&r) {
                out[me as usize].push(r);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(heads: &[&str]) -> Entry {
        Entry {
            headwords: heads.iter().map(|s| s.to_string()).collect(),
            text: String::new(),
        }
    }

    #[test]
    fn names_nodes_through_variants_and_keeps_strangers_literal() {
        let words: Vec<String> = ["一", "工", "江"].map(String::from).to_vec();
        let entries = [entry(&["一", "弌"]), entry(&["工"]), entry(&["江"])];
        let refs = vec![
            vec![],
            vec![],
            vec![(0, '水'), (1, '工'), (2, '弌'), (2, '江'), (1, '工')]
                .into_iter()
                .map(|(r, c)| (r, Named::Char(c)))
                .collect(),
        ];
        let got = resolve(&entries, &refs, &words);
        assert_eq!(
            got[2],
            [
                Ref {
                    role: 0,
                    to: Item::Literal('水')
                },
                Ref {
                    role: 1,
                    to: Item::Node(1)
                },
                Ref {
                    role: 2,
                    to: Item::Node(0)
                },
            ]
        );
        assert!(got[0].is_empty() && got[1].is_empty());
    }
}
