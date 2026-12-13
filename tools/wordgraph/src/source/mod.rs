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
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    pub licence: &'static str,
}

pub const SOURCES: &[Info] = &[
    Info {
        id: "webster-1913",
        name: "Webster's Revised Unabridged Dictionary (1913)",
        url: "https://www.gutenberg.org/ebooks/29765",
        licence: "Public domain",
    },
    Info {
        id: "wordnet",
        name: "Princeton WordNet 3.1",
        url: "https://wordnet.princeton.edu/",
        licence: "WordNet 3.1 licence",
    },
    Info {
        id: "wiktionary-en",
        name: "English Wiktionary",
        url: "https://en.wiktionary.org/",
        licence: "CC BY-SA 4.0",
    },
];
