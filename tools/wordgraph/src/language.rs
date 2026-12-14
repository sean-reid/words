use std::collections::HashSet;

/// How a source's language is matched, set once per source and read by the graph build and the analysis.
/// `keep_case` stores a capitalised headword as written when no lowercase entry exists, rather than lowercased;
/// `capital_names` marks a language whose proper names are the capitalised headwords (the Wiktionary parser drops them);
/// `tokenizer` splits definition text into words; `cased` says whether capitalisation carries meaning
/// (it is off for scripts without case); `tables` lists the lemma tables applied on top of a source's
/// own (form, base) pairs, and an empty list means identity; `function_words` is a file of one word per
/// line (blank lines and lines starting with `#` are skipped) naming the words flagged as grammatical;
/// `elisions` lists prefixes the Words tokenizer drops when a word is elided into the next one, so
/// `l'homme` reads as `homme` (matched before an apostrophe, straight or curly, in any case).
/// A new language is a `Language` constant, a data file of function words, and an `Info` entry.
pub struct Language {
    pub code: &'static str,
    pub tokenizer: Tokenizer,
    pub cased: bool,
    pub keep_case: bool,
    pub capital_names: bool,
    pub tables: &'static [Table],
    pub function_words: &'static str,
    pub elisions: &'static [&'static str],
}

pub enum Tokenizer {
    /// The English tokenizer: apostrophe clitics, n't contractions, abbreviation periods.
    English,
    /// Unicode word segmentation (UAX #29), keeping segments made of letters and digits.
    Words,
    /// One token per alphabetic character, for ideographic scripts.
    Chars,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Table {
    /// WordNet's morphological exception lists.
    WordnetExceptions,
    /// Hand-kept English irregulars and the English suffix rules.
    EnglishRules,
}

pub const ENGLISH: Language = Language {
    code: "en",
    tokenizer: Tokenizer::English,
    cased: true,
    keep_case: false,
    capital_names: false,
    tables: &[Table::WordnetExceptions, Table::EnglishRules],
    function_words: include_str!("../data/english/function-words.txt"),
    elisions: &[],
};

pub const TOKI_PONA: Language = Language {
    code: "tok",
    tokenizer: Tokenizer::Words,
    cased: false,
    keep_case: false,
    capital_names: false,
    tables: &[],
    function_words: include_str!("../data/toki-pona/function-words.txt"),
    elisions: &[],
};

pub const SHUOWEN: Language = Language {
    code: "lzh",
    tokenizer: Tokenizer::Chars,
    cased: false,
    keep_case: false,
    capital_names: false,
    tables: &[],
    function_words: include_str!("../data/shuowen/function-words.txt"),
    elisions: &[],
};

pub const FRENCH: Language = Language {
    code: "fr",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    tables: &[],
    function_words: include_str!("../data/french/function-words.txt"),
    elisions: &[
        "l", "d", "qu", "j", "n", "s", "c", "m", "t", "jusqu", "lorsqu", "puisqu",
    ],
};

pub const GERMAN: Language = Language {
    code: "de",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    tables: &[],
    function_words: include_str!("../data/german/function-words.txt"),
    elisions: &[],
};

pub const RUSSIAN: Language = Language {
    code: "ru",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    tables: &[],
    function_words: include_str!("../data/russian/function-words.txt"),
    elisions: &[],
};

pub const DUTCH: Language = Language {
    code: "nl",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    tables: &[],
    function_words: include_str!("../data/dutch/function-words.txt"),
    elisions: &[],
};

pub const POLISH: Language = Language {
    code: "pl",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    tables: &[],
    function_words: include_str!("../data/polish/function-words.txt"),
    elisions: &[],
};

pub const CZECH: Language = Language {
    code: "cs",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    tables: &[],
    function_words: include_str!("../data/czech/function-words.txt"),
    elisions: &[],
};

pub const GREEK: Language = Language {
    code: "el",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    tables: &[],
    function_words: include_str!("../data/greek/function-words.txt"),
    elisions: &[],
};

impl Language {
    pub fn has(&self, table: Table) -> bool {
        self.tables.contains(&table)
    }

    pub fn function_word_set(&self) -> HashSet<&'static str> {
        self.function_words
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .collect()
    }

    pub fn flags(&self, words: &[String]) -> Vec<bool> {
        let set = self.function_word_set();
        words.iter().map(|w| set.contains(w.as_str())).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn english_keeps_its_149_function_words() {
        let set = ENGLISH.function_word_set();
        assert_eq!(set.len(), 149);
        assert!(set.contains("the") && set.contains("yourselves"));
    }

    #[test]
    fn toki_pona_function_words_skip_comments() {
        let set = TOKI_PONA.function_word_set();
        assert!(set.contains("li") && set.contains("seme"));
        assert!(!set.contains("pona") && !set.iter().any(|w| w.starts_with('#')));
    }

    #[test]
    fn shuowen_function_words_are_single_characters() {
        let set = SHUOWEN.function_word_set();
        assert_eq!(set.len(), 21);
        assert!(set.iter().all(|w| w.chars().count() == 1));
        assert!(set.contains("也") && !set.contains("水"));
    }

    #[test]
    fn native_function_words_cover_articles_and_prepositions() {
        let fr = FRENCH.function_word_set();
        assert!(fr.contains("le") && fr.contains("dans") && !fr.contains("maison"));
        let de = GERMAN.function_word_set();
        assert!(de.contains("der") && de.contains("mit") && !de.contains("haus"));
        let ru = RUSSIAN.function_word_set();
        assert!(ru.contains("для") && ru.contains("что") && !ru.contains("дом"));
        let nl = DUTCH.function_word_set();
        assert!(nl.contains("het") && nl.contains("tussen") && !nl.contains("huis"));
        let pl = POLISH.function_word_set();
        assert!(pl.contains("przez") && pl.contains("który") && !pl.contains("dom"));
        let cs = CZECH.function_word_set();
        assert!(cs.contains("pro") && cs.contains("který") && !cs.contains("dům"));
        let el = GREEK.function_word_set();
        assert!(el.contains("για") && el.contains("αυτός") && !el.contains("σπίτι"));
        let all = [&fr, &de, &ru, &nl, &pl, &cs, &el];
        assert!(all.iter().all(|s| !s.iter().any(|w| w.starts_with('#'))));
    }
}
