use sha2::{Digest, Sha256};
use std::path::Path;
use std::process::Command;

fn sha(path: &Path) -> String {
    let bytes = std::fs::read(path).unwrap();
    Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[test]
fn english_wiktionary_graph_files_are_unchanged() {
    let out = std::env::temp_dir().join(format!("wordgraph-en-{}", std::process::id()));
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/wiktionary.jsonl");
    let status = Command::new(env!("CARGO_BIN_EXE_wordgraph"))
        .args(["wiktionary-en"])
        .arg(&fixture)
        .arg(&out)
        .output()
        .unwrap();
    assert!(status.status.success());
    let pinned = [
        (
            "graph.bin",
            "91077e99b4305bb3211355b347d4563d3aa3a8c989dce970f4485686de20d6b5",
        ),
        (
            "layout.bin",
            "277ba971131c3c0ede9f4fedc6a51e3766a5d63c47b8f2b12504d81ba11bab21",
        ),
        (
            "meta.json",
            "9bf0d165a248a3605cedc250f5c6e79e35ddb99c1665eb82afd2cf4ccca97a94",
        ),
        (
            "metrics.bin",
            "09ab1e8d11d851ec15997ef67bfeae8b5cc8bdd48aa6c99c70baaff0c7dd9e08",
        ),
        (
            "thumb.svg",
            "d2fe9e3cc7088ee6dde32cf2f48df43035b2e10e7454e6ae1652533e51e0a555",
        ),
        (
            "words.bin",
            "519803ca93f2aa01055beebebb93e9794c9f1155a85556a995099a56dd18189a",
        ),
    ];
    for (file, hash) in pinned {
        assert_eq!(sha(&out.join(file)), hash, "{file}");
    }
    std::fs::remove_dir_all(&out).unwrap();
}
