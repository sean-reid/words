#!/usr/bin/env python3
"""Builds the Words Han subset fonts from the pinned Hanazono Mincho release.

  python3 -m venv /tmp/rh && /tmp/rh/bin/pip install fonttools brotli
  /tmp/rh/bin/python scripts/rare-han.py build [--work DIR]   regenerate list and fonts
  /tmp/rh/bin/python scripts/rare-han.py check [--work DIR]   compare the list to the pinned Shuowen source

The list holds every code point in the rare ranges that Shuowen headwords, variants or
explanations use. HanaMinA serves the "A" file, HanaMinB the "B" file.
"""

import argparse
import glob
import hashlib
import io
import json
import re
import sys
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "scripts" / "rare-han-codepoints.txt"
FONTS = ROOT / "public" / "fonts"
WORKFLOW = ROOT / ".github" / "workflows" / "data.yml"

FONT_URL = "https://snapshot.debian.org/file/ced6ff9dde5592d7e668cb566922bdd08e15fbd9"
FONT_SHA256 = "ead623c26f77cb15874dae03d6f581e890225eacfe3fbe9f0665ecd6f4effd11"
FAMILY = "Words Han"
FONT_VERSION = "20170904"

# Code points outside these ranges are left to the system fonts.
RARE = [(0x3400, 0x4DBF), (0xF900, 0xFAFF), (0x20000, 0x2FA1F)]
# Hanazono Mincho A serves these; B serves the rest of plane 2 and above.
FROM_A = [(0x3400, 0x4DBF), (0xF900, 0xFAFF), (0x2F800, 0x2FA1F)]


def within(cp, ranges):
    return any(a <= cp <= b for a, b in ranges)


def fetch(url, sha256=None):
    with urllib.request.urlopen(url, timeout=300) as r:
        data = r.read()
    if sha256 and hashlib.sha256(data).hexdigest() != sha256:
        sys.exit(f"sha256 mismatch for {url}")
    return data


def pinned_source():
    m = re.search(
        r"url: (https://codeload\.github\.com/shuowenjiezi/shuowen/tar\.gz/([0-9a-f]{40}))\s+sha256: ([0-9a-f]{64})",
        WORKFLOW.read_text(),
    )
    if not m:
        sys.exit("no pinned shuowen source in data.yml")
    return m.group(1), m.group(2), m.group(3)


def source_codepoints(work):
    url, commit, sha = pinned_source()
    path = work / f"shuowen-{commit}.tgz"
    data = path.read_bytes() if path.exists() else fetch(url, sha)
    if hashlib.sha256(data).hexdigest() != sha:
        sys.exit(f"{path} does not match the pinned sha256")
    path.write_bytes(data)
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        for m in tar:
            parts = m.name.split("/")
            if not (m.isfile() and len(parts) == 3 and parts[1] == "data" and parts[2].endswith(".json")):
                continue
            try:
                j = json.load(tar.extractfile(m))
                text = j["wordhead"] + j["explanation"]
                int(j["id"])
                for v in j.get("variants") or []:
                    text += v.get("wordhead", "") + v.get("explanation", "")
            except (ValueError, KeyError, TypeError, AttributeError):
                print(f"skipping malformed {m.name}", file=sys.stderr)
                continue
            seen.update(ord(c) for c in text)
    return commit, sorted(c for c in seen if within(c, RARE))


def read_list():
    commit, cps = None, []
    for line in LIST.read_text().splitlines():
        if line.startswith("# source "):
            commit = line.split()[-1]
        elif line and not line.startswith("#"):
            cps.append(int(line, 16))
    return commit, cps


def write_list(commit, cps):
    head = f"# Rare Han code points used by Shuowen at the pinned source\n# source {commit}\n"
    LIST.write_text(head + "".join(f"{c:04X}\n" for c in cps))


def ar_member(blob, name):
    pos = 8
    while pos < len(blob):
        n, size = blob[pos : pos + 16].decode().strip(), int(blob[pos + 48 : pos + 58])
        if n.rstrip("/") == name:
            return blob[pos + 60 : pos + 60 + size]
        pos += 60 + size + size % 2
    sys.exit(f"{name} not in archive")


def hanazono(work):
    path = work / "hanazono.deb"
    blob = path.read_bytes() if path.exists() else fetch(FONT_URL, FONT_SHA256)
    if hashlib.sha256(blob).hexdigest() != FONT_SHA256:
        sys.exit("hanazono.deb does not match the pinned sha256")
    path.write_bytes(blob)
    out = {}
    with tarfile.open(fileobj=io.BytesIO(ar_member(blob, "data.tar.xz"))) as tar:
        for m in tar:
            base = m.name.rsplit("/", 1)[-1]
            if base in ("HanaMinA.ttf", "HanaMinB.ttf"):
                out[base[7]] = tar.extractfile(m).read()
    return out


def rename(font, key):
    name = font["name"]
    name.names = []
    copyright = (
        "Copyright (c) 2011, GlyphWiki Project (kamichi@fonts.jp), with Reserved Font Name "
        '"Hanazono Font", "HanaMinA", "HanaMinB". This Font Software is licensed under the '
        f'SIL Open Font License, Version 1.1. Modified Version: a subset renamed "{FAMILY}".'
    )
    for nid, text in (
        (0, copyright),
        (1, FAMILY),
        (2, "Regular"),
        (3, f"{FAMILY} {key};{FONT_VERSION}"),
        (4, FAMILY),
        (6, FAMILY.replace(" ", "-")),
    ):
        name.setName(text, nid, 3, 1, 0x409)


def subset(source, cps, out, key):
    from fontTools import subset as ft
    from fontTools.ttLib import TTFont

    opts = ft.Options()
    opts.flavor = "woff2"
    opts.layout_features = []
    opts.hinting = False
    opts.notdef_outline = True
    opts.drop_tables += ["FFTM"]
    opts.name_IDs = []
    opts.name_languages = [0x409]
    font = TTFont(io.BytesIO(source))
    sub = ft.Subsetter(opts)
    sub.populate(unicodes=cps)
    sub.subset(font)
    rename(font, key)
    font.flavor = "woff2"
    font.save(out)


def build(work):
    commit, cps = source_codepoints(work)
    write_list(commit, cps)
    src = hanazono(work)
    for key, in_a in (("A", True), ("B", False)):
        part = [c for c in cps if within(c, FROM_A) == in_a]
        out = FONTS / f"words-han-{key.lower()}.woff2"
        subset(src[key], part, out, key)
        print(f"{out.name}: {len(part)} code points, {out.stat().st_size} bytes")


def check(work):
    commit, cps = source_codepoints(work)
    have_commit, have = read_list()
    if have_commit != commit or have != cps:
        added = sorted(set(cps) - set(have))
        gone = sorted(set(have) - set(cps))
        sys.exit(
            f"scripts/rare-han-codepoints.txt is stale for {commit}: "
            f"{len(added)} new ({' '.join(f'U+{c:X}' for c in added[:20])}), {len(gone)} gone. "
            "Run: scripts/rare-han.py build"
        )
    print(f"list matches the pinned source: {len(cps)} code points")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["build", "check"])
    ap.add_argument("--work", type=Path, default=Path("/tmp/words-rare-han"))
    a = ap.parse_args()
    a.work.mkdir(parents=True, exist_ok=True)
    {"build": build, "check": check}[a.mode](a.work)
