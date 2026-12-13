use super::Entry;

/// Parses the Project Gutenberg plain text of Webster's Unabridged Dictionary (1913), ebook 29765.
pub fn parse(text: &str) -> Vec<Entry> {
    let body = gutenberg_body(text);
    let lines: Vec<&str> = body.lines().collect();
    let mut starts = Vec::new();
    for i in 0..lines.len().saturating_sub(1) {
        if is_headword_line(lines[i]) && pronunciation_matches(lines[i], lines[i + 1]) {
            starts.push(i);
        }
    }
    starts.push(lines.len());
    starts
        .windows(2)
        .map(|w| {
            let headwords = split_headwords(lines[w[0]]);
            let text = definition_text(&lines[w[0] + 1..w[1]]);
            Entry { headwords, text }
        })
        .collect()
}

fn gutenberg_body(text: &str) -> &str {
    let start = text
        .find("*** START OF")
        .and_then(|i| text[i..].find('\n').map(|j| i + j + 1))
        .unwrap_or(0);
    let end = text.find("*** END OF").unwrap_or(text.len());
    &text[start..end]
}

fn is_headword_line(line: &str) -> bool {
    let t = line.trim_end();
    !t.is_empty()
        && t.chars().any(char::is_alphabetic)
        && t.chars().all(|c| {
            (c.is_alphabetic() && !c.is_lowercase()) || matches!(c, ' ' | '-' | '\'' | ';' | '.')
        })
}

fn letters(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphabetic())
        .flat_map(char::to_lowercase)
        .collect()
}

fn pronunciation_matches(head: &str, next: &str) -> bool {
    let first = head.split([';', ' ']).next().unwrap_or("");
    let next_first = next.split([' ', ',', '(']).next().unwrap_or("");
    let a = letters(first);
    !a.is_empty() && a == letters(next_first)
}

fn split_headwords(line: &str) -> Vec<String> {
    line.split(';')
        .map(|h| h.trim().trim_end_matches('.').to_lowercase())
        .filter(|h| !h.is_empty())
        .collect()
}

fn paragraphs<'a>(lines: &[&'a str]) -> Vec<Vec<&'a str>> {
    let mut out = Vec::new();
    let mut cur = Vec::new();
    for &l in lines {
        if l.trim().is_empty() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(l);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn is_sense_start(p: &str) -> bool {
    let digits = p.chars().take_while(char::is_ascii_digit).count();
    digits > 0 && p[digits..].starts_with(". ")
}

fn definition_text(lines: &[&str]) -> String {
    let paras = paragraphs(lines);
    let mut out = String::new();
    for p in paras.iter().skip(1) {
        let first = p[0].trim_start();
        let keep = first.starts_with("Defn:") || is_sense_start(first);
        if !keep {
            continue;
        }
        for l in p {
            if l.trim_start().starts_with("--") {
                break;
            }
            out.push_str(l);
            out.push(' ');
        }
    }
    if out.is_empty()
        && let Some(p) = paras.first()
    {
        let joined = p.join(" ");
        let after = match joined.rfind(']') {
            Some(i) => &joined[i + 1..],
            None => joined.split_once(' ').map_or("", |(_, r)| r),
        };
        out.push_str(after);
    }
    clean(&out)
}

/// Drops etymologies, usage labels, quotations, and the "Defn:" marker.
fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth_sq = 0u32;
    let mut in_quote = false;
    for c in s.chars() {
        match c {
            '[' => depth_sq += 1,
            ']' => depth_sq = depth_sq.saturating_sub(1),
            '"' if depth_sq == 0 => in_quote = !in_quote,
            _ if depth_sq == 0 && !in_quote => out.push(c),
            _ => {}
        }
    }
    out.replace("Defn:", " ").replace("Etym:", " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "*** START OF THE BOOK ***\nABACK\nA*back\", adv. Etym: [Pref. a- + back.]\n\n1. Toward the back or rear; backward. \"Therewith aback she started.\" Chaucer.\n\n2. Behind; in the rear.\n -- Taken aback, surprised.\n\nCOLOR; COLOUR\nCol\"or, n. Etym: [OF. color.]\n\nDefn: A property of light. [Obs.]\n\nNote: Not a definition.\n*** END OF THE BOOK ***\n";

    #[test]
    fn parses_entries_senses_and_variants() {
        let e = parse(SAMPLE);
        assert_eq!(e.len(), 2);
        assert_eq!(e[0].headwords, vec!["aback"]);
        assert!(e[0].text.contains("Toward the back or rear"));
        assert!(e[0].text.contains("Behind; in the rear."));
        assert!(!e[0].text.contains("Therewith"));
        assert!(!e[0].text.contains("surprised"));
        assert_eq!(e[1].headwords, vec!["color", "colour"]);
        assert!(e[1].text.contains("A property of light."));
        assert!(!e[1].text.contains("Obs"));
        assert!(!e[1].text.contains("Not a definition"));
    }

    #[test]
    fn falls_back_to_the_first_paragraph() {
        let e = parse("A PER SE\nA per se Etym: (L. per se), one preeminent; a nonesuch.\n");
        assert_eq!(e[0].headwords, vec!["a per se"]);
        assert!(e[0].text.contains("one preeminent"));
    }
}
