pub mod webster;

/// One dictionary entry: its headword spellings (variants first-listed wins) and its definition text.
pub struct Entry {
    pub headwords: Vec<String>,
    pub text: String,
}
