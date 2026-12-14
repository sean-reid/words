use crate::language::{
    CHINESE, CZECH, DUTCH, ENGLISH, ESPERANTO, FRENCH, GERMAN, GREEK, ITALIAN, JAPANESE, Language,
    POLISH, PORTUGUESE, RUSSIAN, SHUOWEN, SIMPLE_ENGLISH, SPANISH, TOKI_PONA, VIETNAMESE,
};
use std::ops::Range;

pub mod johnson;
pub mod revo;
pub mod shuowen;
mod tarball;
pub mod toki_pona;
pub mod webster;
pub mod wiktionary;
pub mod wordnet;

/// One sense of an entry: its part of speech when the source gives one, and where its text sits in
/// the entry's `text`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Sense {
    pub pos: Option<String>,
    pub range: Range<usize>,
    /// The sense is a field label that belongs in front of the sense after it.
    pub label: bool,
}

/// One dictionary entry: its headword spellings (variants first-listed wins) and its definition text,
/// with the byte ranges of its senses, of the runs of text that are markers, not definition, and of
/// the runs that are shown but name no word, such as an abbreviation or a quotation's source.
pub struct Entry {
    pub headwords: Vec<String>,
    pub text: String,
    pub senses: Vec<Sense>,
    pub hidden: Vec<Range<usize>>,
    /// Byte ranges of `text`, sorted and disjoint.
    pub unlinked: Vec<Range<usize>>,
}

impl Entry {
    /// An entry whose senses are the non-blank lines of `text`.
    pub fn new(headwords: Vec<String>, text: String) -> Self {
        let mut senses = Vec::new();
        let mut at = 0;
        for line in text.split_inclusive('\n') {
            if !line.trim().is_empty() {
                senses.push(Sense {
                    range: at..at + line.len(),
                    ..Sense::default()
                });
            }
            at += line.len();
        }
        Entry {
            headwords,
            text,
            senses,
            hidden: Vec::new(),
            unlinked: Vec::new(),
        }
    }
}

/// (inflected or alternative form, base word) pairs a source lists for its own entries.
pub type Forms = Vec<(String, String)>;

pub struct Info {
    pub lang: &'static Language,
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    pub licence: &'static str,
}

pub const SOURCES: &[Info] = &[
    Info {
        lang: &ENGLISH,
        id: "webster-1913",
        name: "Webster's Revised Unabridged Dictionary (1913)",
        url: "https://www.gutenberg.org/ebooks/29765",
        licence: "Public domain",
    },
    Info {
        lang: &ENGLISH,
        id: "johnson-1755",
        name: "Johnson's A Dictionary of the English Language (1755)",
        url: "https://leme.library.utoronto.ca/lexicons/1345/",
        licence: "CC BY 4.0",
    },
    Info {
        lang: &ENGLISH,
        id: "wordnet",
        name: "Princeton WordNet 3.1",
        url: "https://wordnet.princeton.edu/",
        licence: "WordNet 3.1 licence",
    },
    Info {
        lang: &ENGLISH,
        id: "wiktionary-en",
        name: "English Wiktionary",
        url: "https://en.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &FRENCH,
        id: "wiktionary-fr",
        name: "French Wiktionary",
        url: "https://fr.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &GERMAN,
        id: "wiktionary-de",
        name: "German Wiktionary",
        url: "https://de.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &RUSSIAN,
        id: "wiktionary-ru",
        name: "Russian Wiktionary",
        url: "https://ru.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &DUTCH,
        id: "wiktionary-nl",
        name: "WikiWoordenboek (Dutch Wiktionary)",
        url: "https://nl.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &POLISH,
        id: "wiktionary-pl",
        name: "Wikisłownik (Polish Wiktionary)",
        url: "https://pl.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &CZECH,
        id: "wiktionary-cs",
        name: "Wikislovník (Czech Wiktionary)",
        url: "https://cs.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &GREEK,
        id: "wiktionary-el",
        name: "Βικιλεξικό (Greek Wiktionary)",
        url: "https://el.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &SIMPLE_ENGLISH,
        id: "wiktionary-simple",
        name: "Simple English Wiktionary",
        url: "https://simple.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &PORTUGUESE,
        id: "wiktionary-pt",
        name: "Portuguese Wiktionary",
        url: "https://pt.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &SPANISH,
        id: "wiktionary-es",
        name: "Spanish Wiktionary",
        url: "https://es.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &ITALIAN,
        id: "wiktionary-it",
        name: "Italian Wiktionary",
        url: "https://it.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &JAPANESE,
        id: "wiktionary-ja",
        name: "ウィクショナリー日本語版",
        url: "https://ja.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &CHINESE,
        id: "wiktionary-zh",
        name: "維基詞典",
        url: "https://zh.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &VIETNAMESE,
        id: "wiktionary-vi",
        name: "Từ điển mở Wiktionary",
        url: "https://vi.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &TOKI_PONA,
        id: "toki-pona",
        name: "lipu Linku, toki pona definitions",
        url: "https://github.com/lipu-linku/sona",
        licence: "CC BY-SA 4.0",
    },
    Info {
        lang: &SHUOWEN,
        id: "shuowen",
        name: "Shuowen Jiezi (說文解字)",
        url: "https://github.com/shuowenjiezi/shuowen",
        licence: "Apache-2.0 (text public domain)",
    },
    Info {
        lang: &ESPERANTO,
        id: "reta-vortaro",
        name: "Reta Vortaro",
        url: "https://github.com/revuloj/revo-fonto",
        licence: "GPL-2.0",
    },
];
