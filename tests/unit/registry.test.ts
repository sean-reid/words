import { describe, expect, it } from "vitest";
import {
  type DictSummary,
  type Entry,
  type Index,
  thumbUrl,
} from "../../src/app/data";
import { MIN_LABEL } from "../../src/app/explorer";
import { nameHtml, panelHtml } from "../../src/app/picker";
import {
  displayName,
  groupDicts,
  nameLang,
  OTHER,
  shortName,
} from "../../src/app/registry";

const dict = (id: string, name = id, nodes = 1234): DictSummary => ({
  id,
  name,
  url: "",
  licence: "",
  nodes,
  edges: 0,
  kernel: 0,
  core: 0,
});

const thumb = (index: Index, entry: Entry) => thumbUrl("/data", index, entry);

describe("groupDicts", () => {
  const ids = [
    "toki-pona",
    "reta-vortaro",
    "wiktionary-ru",
    "shuowen",
    "wiktionary-fr",
    "wordnet",
    "wiktionary-de",
    "wiktionary-vi",
    "webster-1913",
    "wiktionary-zh",
    "wiktionary-ja",
  ];
  const groups = groupDicts(ids.map((id) => dict(id)));

  it("puts English first, then the rest by English name", () => {
    expect(groups.map((g) => g.language.english)).toEqual([
      "English",
      "Chinese",
      "Classical Chinese",
      "Esperanto",
      "French",
      "German",
      "Japanese",
      "Russian",
      "Toki Pona",
      "Vietnamese",
    ]);
  });

  it("groups the new editions under their languages", () => {
    const g = groupDicts(
      [
        "wiktionary-it",
        "wiktionary-simple",
        "wiktionary-pt",
        "wiktionary-es",
      ].map((id) => dict(id)),
    );
    expect(g.map((x) => x.language.english)).toEqual([
      "English",
      "Italian",
      "Portuguese",
      "Spanish",
    ]);
  });

  it("tags the Chinese group as Traditional Chinese", () => {
    const zh = groups.find((g) => g.language.code === "zh")!;
    expect(zh.language.tag).toBe("zh-Hant");
    expect(zh.dicts.map((d) => d.id)).toEqual(["wiktionary-zh"]);
  });

  it("keeps the order dictionaries arrive in within a group", () => {
    expect(groups[0]!.dicts.map((d) => d.id)).toEqual([
      "wordnet",
      "webster-1913",
    ]);
  });

  it("puts an unknown id under Other, last, even when it is the only one", () => {
    const withNew = groupDicts([dict("new-one", "Newdict"), dict("wordnet")]);
    expect(withNew.map((g) => g.language)).toHaveLength(2);
    expect(withNew[1]!.language).toBe(OTHER);
    expect(withNew[1]!.dicts[0]!.id).toBe("new-one");
    expect(groupDicts([dict("x")])[0]!.language).toBe(OTHER);
  });

  it("omits languages with no dictionary", () => {
    expect(groupDicts([dict("wordnet")])).toHaveLength(1);
    expect(groupDicts([])).toEqual([]);
  });
});

describe("names", () => {
  it("uses each edition's own name", () => {
    expect(displayName(dict("wiktionary-fr"))).toBe("Wiktionnaire");
    expect(displayName(dict("wiktionary-ru"))).toBe("Викисловарь");
    expect(displayName(dict("wiktionary-pt"))).toBe("Wikcionário");
    expect(displayName(dict("wiktionary-es"))).toBe("Wikcionario");
    expect(displayName(dict("wiktionary-it"))).toBe("Wikizionario");
    expect(shortName(dict("wiktionary-simple"))).toBe("Simple English");
    expect(displayName(dict("toki-pona"))).toBe("lipu Linku");
    expect(displayName(dict("reta-vortaro"))).toBe("Reta Vortaro");
    expect(nameLang("reta-vortaro")).toBe("eo");
    expect(shortName(dict("shuowen"))).toBe("Shuowen 說文解字");
    expect(shortName(dict("webster-1913"))).toBe("Webster's 1913");
    expect(shortName(dict("wiktionary-vi"))).toBe("Wiktionary VI");
    expect(shortName(dict("johnson-1755"))).toBe("Johnson's Dictionary 1755");
  });

  it("falls back to the published name for an unknown id", () => {
    expect(shortName(dict("new-one", "A New Dictionary"))).toBe(
      "A New Dictionary",
    );
    expect(displayName(dict("new-one", "A New Dictionary"))).toBe(
      "A New Dictionary",
    );
  });
});

describe("panelHtml", () => {
  const index: Index = {
    version: "v1",
    dictionaries: [
      dict("wordnet", "WordNet", 147306),
      dict("shuowen", "Shuowen", 9000),
      dict("new-one", "Newdict <b>"),
      { ...dict("blobbed", "Blobbed"), meta: "m1", thumb: "t1" },
    ],
  };
  const html = panelHtml(index, "shuowen", thumb);

  it("marks the current dictionary and links every entry", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain(
      '<a href="/shuowen" data-id="shuowen" aria-current="page">',
    );
    expect(html).toContain('href="/wordnet"');
    expect(html).toContain('href="/new-one"');
  });

  it("marks the index link current when no dictionary is", () => {
    expect(panelHtml(index, null, thumb)).toContain(
      '<a class="pall" href="/" aria-current="page">',
    );
  });

  it("tags native names with their language and defers thumbnails", () => {
    expect(html).toContain(
      '<span lang="zh-Hant">文言</span><span class="pen"> · Classical Chinese</span>',
    );
    expect(html).toContain('<span lang="zh-Hant">說文解字</span>');
    expect(html).toContain('data-src="/data/v1/wordnet/thumb.svg"');
    expect(html).toContain('data-src="/data/blobs/t1"');
    expect(html).not.toMatch(/ src=/);
    expect(html).toContain("147,306");
  });

  it("escapes names and groups the unknown one under Other", () => {
    expect(html).toContain("Newdict &lt;b&gt;");
    expect(html).not.toContain("<b>");
    expect(html).toContain(">Other</p>");
  });
});

describe("nameHtml", () => {
  it("tags every Han-initial name, however often it is called", () => {
    for (let i = 0; i < 3; i++) {
      expect(nameHtml("說文解字", "en")).toBe(
        '<span lang="zh-Hant">說文解字</span>',
      );
      expect(nameHtml("文言", "")).toBe('<span lang="zh-Hant">文言</span>');
    }
  });

  it("splits mixed names and keeps the given language on the rest", () => {
    expect(nameHtml("Shuowen 說文解字", "en")).toBe(
      '<span lang="en">Shuowen </span><span lang="zh-Hant">說文解字</span>',
    );
  });
});

describe("MIN_LABEL", () => {
  it("labels two-letter Esperanto headwords such as ĉu and la", () => {
    expect(MIN_LABEL["reta-vortaro"]).toBe(2);
    expect(MIN_LABEL["toki-pona"]).toBe(2);
    expect(MIN_LABEL["shuowen"]).toBe(1);
  });
});
