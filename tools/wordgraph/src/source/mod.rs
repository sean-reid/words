use crate::language::{ENGLISH, FRENCH, GERMAN, Language, RUSSIAN, SHUOWEN, TOKI_PONA};

pub mod shuowen;
pub mod toki_pona;
pub mod webster;
pub mod wiktionary;
pub mod wordnet;

/// One dictionary entry: its headword spellings (variants first-listed wins) and its definition text.
pub struct Entry {
    pub headwords: Vec<String>,
    pub text: String,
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
];
