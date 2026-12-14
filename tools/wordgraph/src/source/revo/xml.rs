/// A markup event of the Reta Vortaro XML. Text is raw: entities are not decoded.
pub enum Event<'a> {
    Open {
        name: &'a str,
        attrs: &'a str,
        empty: bool,
    },
    Close(&'a str),
    Text(&'a str),
    /// The content of a CDATA section, which has no entities.
    CData(&'a str),
}

/// Splits `xml` into events. The prolog, doctype (with its internal subset), comments and processing
/// instructions are skipped. Input that ends inside a tag, comment or section stops the stream there.
pub fn events(xml: &str) -> Vec<Event<'_>> {
    let mut out = Vec::new();
    let mut rest = xml;
    while !rest.is_empty() {
        let Some(lt) = rest.find('<') else {
            out.push(Event::Text(rest));
            break;
        };
        if lt > 0 {
            out.push(Event::Text(&rest[..lt]));
        }
        rest = &rest[lt..];
        if let Some(body) = rest.strip_prefix("<![CDATA[") {
            let Some(end) = body.find("]]>") else { break };
            out.push(Event::CData(&body[..end]));
            rest = &body[end + 3..];
            continue;
        }
        let skip_to = if rest.starts_with("<!--") {
            Some("-->")
        } else if rest.starts_with("<?") {
            Some("?>")
        } else {
            None
        };
        if let Some(end) = skip_to {
            let Some(at) = rest.find(end) else { break };
            rest = &rest[at + end.len()..];
            continue;
        }
        let Some(gt) = tag_end(rest) else { break };
        let tag = &rest[1..gt];
        rest = &rest[gt + 1..];
        if tag.starts_with('!') {
            continue;
        }
        if let Some(name) = tag.strip_prefix('/') {
            out.push(Event::Close(name.trim()));
            continue;
        }
        let empty = tag.ends_with('/');
        let tag = tag.strip_suffix('/').unwrap_or(tag);
        let (name, attrs) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
        out.push(Event::Open { name, attrs, empty });
    }
    out
}

/// The byte offset of the `>` that ends the tag or declaration at the start of `s`, skipping quoted
/// strings and the `[...]` internal subset of a doctype.
fn tag_end(s: &str) -> Option<usize> {
    let mut quote = None;
    let mut subset = 0usize;
    for (i, c) in s.char_indices() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(c),
            (None, '[') => subset += 1,
            (None, ']') => subset = subset.saturating_sub(1),
            (None, '>') if subset == 0 => return Some(i),
            _ => {}
        }
    }
    None
}

/// The value of attribute `name` in a tag's attribute text.
pub fn attr<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let mut rest = attrs;
    while let Some(eq) = rest.find('=') {
        let key = rest[..eq].trim();
        let after = rest[eq + 1..].trim_start();
        let quote = after.chars().next().filter(|c| matches!(c, '"' | '\''))?;
        let body = &after[1..];
        let close = body.find(quote)?;
        if key == name {
            return Some(&body[..close]);
        }
        rest = &body[close + 1..];
    }
    None
}

/// The character a named or numeric entity stands for. Entities the Reta Vortaro defines for its own
/// markup and ones outside the dictionary's alphabet are `None`.
pub fn entity(name: &str) -> Option<char> {
    if let Some(num) = name.strip_prefix('#') {
        let code = match num.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => num.parse().ok()?,
        };
        return char::from_u32(code);
    }
    Some(match name {
        "ccirc" => 'ĉ',
        "Ccirc" => 'Ĉ',
        "gcirc" => 'ĝ',
        "Gcirc" => 'Ĝ',
        "hcirc" => 'ĥ',
        "Hcirc" => 'Ĥ',
        "jcirc" => 'ĵ',
        "Jcirc" => 'Ĵ',
        "scirc" => 'ŝ',
        "Scirc" => 'Ŝ',
        "ubreve" => 'ŭ',
        "Ubreve" => 'Ŭ',
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "leftquot" => '\u{ab}',
        "rightquot" => '\u{bb}',
        "ndash" => '\u{2013}',
        "mdash" => '\u{2014}',
        _ => return None,
    })
}

/// The longest entity name read after an ampersand.
const MAX_ENTITY: usize = 12;

/// `text` with entities decoded. An entity with no known character becomes a space and is
/// counted in `unknown`.
pub fn decode(text: &str, unknown: &mut usize) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        let name = rest.as_bytes()[1..]
            .iter()
            .take(MAX_ENTITY + 1)
            .position(|&b| b == b';')
            .map(|semi| &rest[1..1 + semi])
            .filter(|n| {
                !n.is_empty()
                    && n.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"#_.-".contains(&b))
            });
        let Some(name) = name else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        match entity(name) {
            Some(c) => out.push(c),
            None => {
                *unknown += 1;
                out.push(' ');
            }
        }
        rest = &rest[name.len() + 2..];
    }
    out.push_str(rest);
    out
}

/// Esperanto letters written in the x-system (cx, gx, hx, jx, sx, ux) as the letters themselves.
pub fn unxify(text: &str, converted: &mut usize) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let letter = match c {
            'c' => 'ĉ',
            'g' => 'ĝ',
            'h' => 'ĥ',
            'j' => 'ĵ',
            's' => 'ŝ',
            'u' => 'ŭ',
            'C' => 'Ĉ',
            'G' => 'Ĝ',
            'H' => 'Ĥ',
            'J' => 'Ĵ',
            'S' => 'Ŝ',
            'U' => 'Ŭ',
            _ => {
                out.push(c);
                continue;
            }
        };
        if matches!(chars.peek(), Some('x' | 'X')) {
            chars.next();
            *converted += 1;
            out.push(letter);
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_tags_text_and_skips_the_prolog() {
        let xml = "<?xml version=\"1.0\"?>\n<!DOCTYPE a SYSTEM \"x.dtd\">\n<a b=\"1\"><!-- c --><tld lit=\"K\"/>o&amp;</a>";
        let got: Vec<String> = events(xml)
            .iter()
            .map(|e| match e {
                Event::Open { name, empty, .. } => format!("open {name} {empty}"),
                Event::Close(n) => format!("close {n}"),
                Event::Text(t) => format!("text {}", t.trim()),
                Event::CData(t) => format!("cdata {t}"),
            })
            .filter(|s| s != "text ")
            .collect();
        assert_eq!(
            got,
            ["open a false", "open tld true", "text o&amp;", "close a"]
        );
    }

    fn shape(xml: &str) -> Vec<String> {
        events(xml)
            .iter()
            .map(|e| match e {
                Event::Open { name, empty, .. } => format!("open {name} {empty}"),
                Event::Close(n) => format!("close {n}"),
                Event::Text(t) => format!("text {t}"),
                Event::CData(t) => format!("cdata {t}"),
            })
            .collect()
    }

    #[test]
    fn input_that_ends_inside_markup_stops_there() {
        assert_eq!(shape("<a>x<b"), ["open a false", "text x"]);
        assert_eq!(shape("<a>x<!-- never closed"), ["open a false", "text x"]);
        assert_eq!(shape("<a><![CDATA[x"), ["open a false"]);
        assert_eq!(shape("<a>x<?pi"), ["open a false", "text x"]);
        assert_eq!(shape("<a b=\"c"), Vec::<String>::new());
    }

    #[test]
    fn a_stray_close_tag_is_an_event_for_the_caller_to_judge() {
        assert_eq!(shape("</a>x"), ["close a", "text x"]);
    }

    #[test]
    fn cdata_is_text_without_entity_decoding_or_tags() {
        assert_eq!(
            shape("<a><![CDATA[<b> &amp; ]]>t</a>"),
            ["open a false", "cdata <b> &amp; ", "text t", "close a"]
        );
    }

    #[test]
    fn a_doctype_with_an_internal_subset_ends_at_its_own_bracket() {
        let xml = "<!DOCTYPE v [ <!ENTITY e \"a>b\"> <!ELEMENT v ANY> ]><v>x</v>";
        assert_eq!(shape(xml), ["open v false", "text x", "close v"]);
    }

    #[test]
    fn a_greater_than_sign_inside_an_attribute_does_not_end_the_tag() {
        let xml = "<a t=\"x>y\" u='>'>z</a>";
        assert_eq!(shape(xml), ["open a false", "text z", "close a"]);
        assert_eq!(attr("t=\"x>y\" u='>'", "u"), Some(">"));
    }

    #[test]
    fn multibyte_text_next_to_markup_and_ampersands_is_kept_whole() {
        assert_eq!(
            shape("<a>ŭ<b/>ĉ&ĝ</a>é"),
            [
                "open a false",
                "text ŭ",
                "open b true",
                "text ĉ&ĝ",
                "close a",
                "text é"
            ]
        );
        let mut n = 0;
        assert_eq!(decode("ŭ&ĉ;&é&amp;", &mut n), "ŭ&ĉ;&é&");
    }

    #[test]
    fn reads_attributes_in_either_quote_style() {
        let a = "tip=\"super\" cel='bon.0a' lit=\"K\"";
        assert_eq!(attr(a, "cel"), Some("bon.0a"));
        assert_eq!(attr(a, "lit"), Some("K"));
        assert_eq!(attr(a, "var"), None);
    }

    #[test]
    fn decodes_esperanto_and_numeric_entities() {
        let mut unknown = 0;
        let got = decode(
            "&ccirc;iu a&ubreve; &#x15D;i &#8211; &Monato; &WCW",
            &mut unknown,
        );
        assert_eq!(got, "ĉiu aŭ ŝi \u{2013}   &WCW");
        assert_eq!(unknown, 1);
    }

    #[test]
    fn an_ampersand_without_a_semicolon_stays_and_the_search_is_bounded() {
        let mut unknown = 0;
        let run = "&".repeat(200_000);
        assert_eq!(decode(&run, &mut unknown), run);
        assert_eq!(
            decode("a & b &amp c; é&é;", &mut unknown),
            "a & b &amp c; é&é;"
        );
        assert_eq!(unknown, 0);
        assert_eq!(decode("&c_a;&x-y.z;", &mut unknown), "  ");
        assert_eq!(unknown, 2);
        let mut unknown = 0;
        assert_eq!(decode("&ccirc;&scirc", &mut unknown), "ĉ&scirc");
    }

    #[test]
    fn converts_x_system_letters_only() {
        let mut n = 0;
        assert_eq!(unxify("cxu Gxis sxi ajxo mix", &mut n), "ĉu Ĝis ŝi aĵo mix");
        assert_eq!(n, 4);
    }
}
