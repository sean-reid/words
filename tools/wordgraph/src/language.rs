use std::collections::HashSet;

/// How a source's language is matched, set once per source and read by the graph build and the analysis.
/// `keep_case` stores a capitalised headword as written when no lowercase entry exists, rather than lowercased;
/// `capital_names` marks a language whose proper names are the capitalised headwords (the Wiktionary parser drops them);
/// `tokenizer` splits definition text into words; `cased` says whether capitalisation carries meaning
/// (it is off for scripts without case); `form_categories` names the sense categories that mark an
/// inflected form in an edition with no form-of data; `placeholders` lists gloss prefixes that stand in
/// for a missing definition; `tables` lists the lemma tables applied on top of a source's
/// own (form, base) pairs, and an empty list means identity; `function_words` is a file of one word per
/// line (blank lines and lines starting with `#` are skipped) naming the words flagged as grammatical;
/// `elisions` lists prefixes the Words tokenizer drops when a word is elided into the next one, so
/// `l'homme` reads as `homme` (matched before an apostrophe, straight or curly, in any case);
/// `reading_tags` lists the tags of a headword's `forms` entries that give its pronunciation, which
/// are not read as variants of the headword; `shared_codes` lists other `lang_code`s whose entries
/// belong to the edition's language too; `kept_pos` lists parts of speech the parser otherwise skips;
/// `glossless_chars` keeps a single-character headword whose entry has no gloss, or is a bare
/// character entry (its gloss is not read), as a node with no definition, but only when some other
/// gloss uses the character; `scrub_glosses` cleans what the extraction leaves in glosses: magic
/// words, page markup, and the stub that sends a variant character to its headword.
/// A new language is a `Language` constant, a data file of function words, and an `Info` entry.
pub struct Language {
    pub code: &'static str,
    pub tokenizer: Tokenizer,
    pub cased: bool,
    pub keep_case: bool,
    pub capital_names: bool,
    pub form_categories: &'static [&'static str],
    pub placeholders: &'static [&'static str],
    pub tables: &'static [Table],
    pub function_words: &'static str,
    pub elisions: &'static [&'static str],
    pub reading_tags: &'static [&'static str],
    pub shared_codes: &'static [&'static str],
    pub kept_pos: &'static [&'static str],
    pub glossless_chars: bool,
    pub scrub_glosses: bool,
}

pub enum Tokenizer {
    /// The English tokenizer: apostrophe clitics, n't contractions, abbreviation periods.
    English,
    /// Unicode word segmentation (UAX #29), keeping segments made of letters and digits.
    Words,
    /// One token per alphabetic character, for ideographic scripts.
    Chars,
    /// Longest match against the dictionary's own headwords, for text written without spaces
    /// or with headwords of several words; a unit that starts no headword is a token of its own.
    Segment(Unit),
}

/// What a segmented headword is made of.
#[derive(Clone, Copy, PartialEq)]
pub enum Unit {
    /// A character; a run of letters outside Han and kana counts as one.
    Char,
    /// A whitespace-separated word, the syllable of a language that spaces its syllables.
    Syllable,
}

impl Unit {
    /// The text between two units of one headword.
    pub fn joiner(self) -> &'static str {
        match self {
            Unit::Char => "",
            Unit::Syllable => " ",
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Table {
    /// WordNet's morphological exception lists.
    WordnetExceptions,
    /// Hand-kept English irregulars and the English suffix rules.
    EnglishRules,
    /// Esperanto's regular endings, word classes and affixes.
    Esperanto,
}

pub const ENGLISH: Language = Language {
    code: "en",
    tokenizer: Tokenizer::English,
    cased: true,
    keep_case: false,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[Table::WordnetExceptions, Table::EnglishRules],
    function_words: include_str!("../data/english/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const SIMPLE_ENGLISH: Language = Language {
    form_categories: &[
        "Plurals",
        "Past participles",
        "Past tense forms",
        "Present participles",
        "Third-person singular forms",
        "Comparative forms",
        "Superlative forms",
        "Simple past forms",
        "Negative forms",
    ],
    ..ENGLISH
};

pub const TOKI_PONA: Language = Language {
    code: "tok",
    tokenizer: Tokenizer::Words,
    cased: false,
    keep_case: false,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/toki-pona/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const SHUOWEN: Language = Language {
    code: "lzh",
    tokenizer: Tokenizer::Chars,
    cased: false,
    keep_case: false,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/shuowen/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const FRENCH: Language = Language {
    code: "fr",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/french/function-words.txt"),
    elisions: &[
        "l", "d", "qu", "j", "n", "s", "c", "m", "t", "jusqu", "lorsqu", "puisqu",
    ],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const GERMAN: Language = Language {
    code: "de",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/german/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const RUSSIAN: Language = Language {
    code: "ru",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/russian/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const JAPANESE: Language = Language {
    code: "ja",
    tokenizer: Tokenizer::Segment(Unit::Char),
    cased: false,
    keep_case: false,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/japanese/function-words.txt"),
    elisions: &[],
    reading_tags: &["transliteration"],
    shared_codes: &["mul"],
    kept_pos: &["name", "phrase", "proverb", "character"],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const CHINESE: Language = Language {
    code: "zh",
    tokenizer: Tokenizer::Segment(Unit::Char),
    cased: false,
    keep_case: false,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/chinese/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &["mul"],
    kept_pos: &["name", "phrase", "proverb"],
    glossless_chars: true,
    scrub_glosses: true,
};

pub const VIETNAMESE: Language = Language {
    code: "vi",
    tokenizer: Tokenizer::Segment(Unit::Syllable),
    cased: true,
    keep_case: true,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/vietnamese/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const DUTCH: Language = Language {
    code: "nl",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/dutch/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const POLISH: Language = Language {
    code: "pl",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/polish/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const CZECH: Language = Language {
    code: "cs",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/czech/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const GREEK: Language = Language {
    code: "el",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/greek/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const PORTUGUESE: Language = Language {
    code: "pt",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: true,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/portuguese/function-words.txt"),
    elisions: &["d"],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const SPANISH: Language = Language {
    code: "es",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[],
    function_words: include_str!("../data/spanish/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const ITALIAN: Language = Language {
    code: "it",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    form_categories: &[],
    placeholders: &["definizione mancante"],
    tables: &[],
    function_words: include_str!("../data/italian/function-words.txt"),
    elisions: &[
        "l", "un", "d", "s", "c", "m", "t", "v", "n", "dell", "all", "dall", "nell", "sull",
        "quest", "quell", "dov", "anch", "tutt", "senz", "nient", "qualcos", "sant", "quant",
        "cos",
    ],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

pub const ESPERANTO: Language = Language {
    code: "eo",
    tokenizer: Tokenizer::Words,
    cased: true,
    keep_case: true,
    capital_names: false,
    form_categories: &[],
    placeholders: &[],
    tables: &[Table::Esperanto],
    function_words: include_str!("../data/esperanto/function-words.txt"),
    elisions: &[],
    reading_tags: &[],
    shared_codes: &[],
    kept_pos: &[],
    glossless_chars: false,
    scrub_glosses: false,
};

impl Language {
    /// Headwords may hold several words, joined by single spaces.
    pub fn spaced_headwords(&self) -> bool {
        matches!(self.tokenizer, Tokenizer::Segment(Unit::Syllable))
    }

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

    #[test]
    fn portuguese_function_words_include_the_contractions() {
        let pt = PORTUGUESE.function_word_set();
        assert!(pt.contains("pelo") && pt.contains("do") && !pt.contains("livro"));
        assert!(!pt.iter().any(|w| w.starts_with('#')));
    }

    #[test]
    fn spanish_function_words_include_the_contractions() {
        let es = SPANISH.function_word_set();
        assert!(es.contains("del") && es.contains("al") && !es.contains("libro"));
        assert!(!es.iter().any(|w| w.starts_with('#')));
    }

    #[test]
    fn italian_function_words_include_the_contractions() {
        let it = ITALIAN.function_word_set();
        assert!(it.contains("nella") && it.contains("sul") && !it.contains("libro"));
        assert!(!it.iter().any(|w| w.starts_with('#')));
    }

    #[test]
    fn simple_english_shares_every_english_table() {
        assert_eq!(
            SIMPLE_ENGLISH.function_word_set(),
            ENGLISH.function_word_set()
        );
        assert!(
            SIMPLE_ENGLISH.has(Table::EnglishRules) && SIMPLE_ENGLISH.has(Table::WordnetExceptions)
        );
        assert!(matches!(SIMPLE_ENGLISH.tokenizer, Tokenizer::English));
    }

    #[test]
    fn segmented_languages_list_particles_and_multi_word_function_words() {
        let ja = JAPANESE.function_word_set();
        assert!(ja.contains("の") && ja.contains("において") && !ja.contains("青"));
        let zh = CHINESE.function_word_set();
        assert!(zh.contains("的") && zh.contains("作為") && !zh.contains("電腦"));
        let vi = VIETNAMESE.function_word_set();
        assert!(vi.contains("và") && vi.contains("có thể") && !vi.contains("nước"));
        assert!(!ja.iter().chain(&zh).chain(&vi).any(|w| w.starts_with('#')));
        assert!(VIETNAMESE.spaced_headwords() && !CHINESE.spaced_headwords());
    }

    #[test]
    fn esperanto_function_words_cover_the_correlative_table() {
        let eo = ESPERANTO.function_word_set();
        for w in [
            "la", "kaj", "ĉu", "kiu", "tiam", "ĉio", "neniel", "ili", "sia", "ke", "jam",
            "ankoraŭ", "ĉi", "plu",
        ] {
            assert!(eo.contains(w), "{w}");
        }
        assert!(!eo.contains("bona") && !eo.iter().any(|w| w.starts_with('#')));
    }
}
