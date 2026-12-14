use std::path::{Path, PathBuf};
use std::process::Command;

struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn build(id: &str, fixture: &str) -> serde_json::Value {
    let out = TempDir(std::env::temp_dir().join(format!("wordgraph-{id}-{}", std::process::id())));
    let input = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(fixture);
    let run = Command::new(env!("CARGO_BIN_EXE_wordgraph"))
        .arg(id)
        .arg(&input)
        .arg(&out.0)
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    serde_json::from_slice(&std::fs::read(out.0.join("meta.json")).unwrap()).unwrap()
}

#[test]
fn each_new_edition_builds_end_to_end_from_its_fixture() {
    let editions = [
        (
            "wiktionary-simple",
            "wiktionary-simple.jsonl",
            "Simple English Wiktionary",
        ),
        (
            "wiktionary-pt",
            "wiktionary-pt.jsonl",
            "Portuguese Wiktionary",
        ),
        ("wiktionary-es", "wiktionary-es.jsonl", "Spanish Wiktionary"),
        ("wiktionary-it", "wiktionary-it.jsonl", "Italian Wiktionary"),
    ];
    for (id, fixture, name) in editions {
        let meta = build(id, fixture);
        assert_eq!(meta["id"], id);
        assert_eq!(meta["name"], name);
        assert_eq!(meta["licence"], "CC BY-SA 4.0");
        assert!(meta["nodes"].as_u64().unwrap() >= 5, "{id}");
        assert!(meta["edges"].as_u64().unwrap() > 0, "{id}");
        assert!(meta["function_words"].as_u64().unwrap() > 0, "{id}");
    }
}
