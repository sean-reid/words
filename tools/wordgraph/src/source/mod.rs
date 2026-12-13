pub mod webster;
pub mod wordnet;

/// One dictionary entry: its headword spellings (variants first-listed wins) and its definition text.
pub struct Entry {
    pub headwords: Vec<String>,
    pub text: String,
}

/// Static facts about a supported dictionary.
#[allow(dead_code)]
pub struct Info {
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    pub licence: &'static str,
}

#[allow(dead_code)]
pub const SOURCES: &[Info] = &[Info {
    id: "wordnet",
    name: "Princeton WordNet 3.1",
    url: "https://wordnet.princeton.edu/",
    licence: "WordNet 3.1 licence",
}];
