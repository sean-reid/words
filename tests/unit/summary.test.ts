import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Meta } from "../../src/app/data";
import { footer, legend, ranks, rings, summary } from "../../src/app/summary";

const out = process.env.WORDGRAPH_OUT;
const n = (x: number) => x.toLocaleString("en-US");

describe.skipIf(!out)(
  "the summary from the wordgraph fixture meta.json",
  () => {
    let meta: Meta;
    beforeAll(() => {
      meta = JSON.parse(readFileSync(join(out!, "meta.json"), "utf8")) as Meta;
    });

    it("states the numbers from meta.json", () => {
      const html = summary(meta, false);
      for (const x of [
        meta.nodes,
        meta.edges,
        meta.never_used,
        meta.kernel,
        meta.core,
      ]) {
        expect(html).toContain(`<span class="num">${n(x)}</span>`);
      }
      expect(html).toContain(`>${n(meta.weak_components - 1)}</span> island`);
      for (const title of [
        "Size",
        "The kernel",
        "Grounding set",
        "Cycles",
        "Synonym rings",
        "Most used",
        "Islands",
      ]) {
        expect(html).toContain(`<h2>${title}</h2>`);
      }
    });

    it("shows the content lists until function words are included", () => {
      const [first] = meta.content.top_used[0]!;
      const [all] = meta.top_used[0]!;
      expect(ranks(meta, false)).toContain(`>${first}</a>`);
      expect(ranks(meta, true)).toContain(`>${all}</a>`);
      expect(ranks(meta, false)).not.toEqual(ranks(meta, true));
      expect(rings(meta, true).split("</li>").length).toBeGreaterThan(1);
    });

    it("lists a band count for each ring", () => {
      const html = legend(meta);
      meta.bands.forEach((b, i) => {
        expect(html).toContain(`var(--grey-${i})`);
        expect(html).toContain(`<span class="num">${n(b)}</span>`);
      });
    });

    it("links the source, the reference and the code, and states the licence", () => {
      const html = footer(meta);
      expect(html).toContain(`href="${meta.url}"`);
      expect(html).toContain("arxiv.org/abs/1411.0129");
      expect(html).toContain("github.com/sean-reid/words");
      expect(html).toContain(meta.licence);
    });

    it("escapes words from the data", () => {
      const evil = { ...meta, longest_shortest_cycle: ["<b>x</b>", "y"] };
      expect(summary(evil, false)).not.toContain("<b>x</b>");
      expect(summary(evil, false)).toContain("&lt;b&gt;x&lt;/b&gt;");
    });

    it("links only http and https sources and never throws on a bad url", () => {
      expect(footer({ ...meta, url: "https://example.org/x" })).toContain(
        'href="https://example.org/x"',
      );
      for (const url of [
        "javascript:alert(1)",
        "not a url",
        "",
        "ftp://example.org/",
      ]) {
        const html = footer({ ...meta, url });
        expect(html).not.toContain(`href="${url}"`);
        expect(html).not.toContain("javascript:");
        expect(html).toContain(
          `<span>Source: ${meta.id === "webster-1913" ? "Project Gutenberg" : meta.id}</span>`,
        );
      }
      const bad = footer({ ...meta, id: "demo", url: "nope" });
      expect(bad).toContain("<span>Source: demo</span>");
    });

    it("states CC BY-SA 4.0 with attribution for Wiktionary and the licence for WordNet", () => {
      const wikt = footer({
        ...meta,
        id: "wiktionary-en",
        name: "English Wiktionary",
        licence: "CC BY-SA 4.0",
      });
      expect(wikt).toContain(
        "Derived from English Wiktionary by its contributors",
      );
      expect(wikt).toContain("creativecommons.org/licenses/by-sa/4.0");
      const wn = footer({
        ...meta,
        id: "wordnet",
        licence: "WordNet 3.1 licence",
      });
      expect(wn).toContain("wordnet.princeton.edu/license");
      expect(wn).toContain(
        "WordNet 3.1 Copyright 2011 by Princeton University. All rights reserved.",
      );
      expect(wikt).not.toContain("Princeton");
    });

    it("states GPL-2.0 with a link to the licence and to the source repository", () => {
      const html = footer({
        ...meta,
        id: "reta-vortaro",
        name: "Reta Vortaro",
        url: "https://github.com/revuloj/revo-fonto",
        licence: "GPL-2.0",
      });
      expect(html).toContain("Derived from Reta Vortaro by its contributors");
      expect(html).toContain(
        'href="https://www.gnu.org/licenses/old-licenses/gpl-2.0.html">GPL-2.0</a>',
      );
      expect(html).toContain(
        'href="https://github.com/revuloj/revo-fonto">Source: revuloj/revo-fonto</a>',
      );
    });

    it("credits LEME and links CC BY 4.0 for Johnson's Dictionary", () => {
      const johnson = footer({
        ...meta,
        id: "johnson-1755",
        url: "https://leme.library.utoronto.ca/lexicons/1345/",
        licence: "CC BY 4.0",
      });
      expect(johnson).toContain(
        "Lexicons of Early Modern English, ed. Ian Lancashire (Toronto: University of Toronto Press, 2018).",
      );
      expect(johnson).toContain("creativecommons.org/licenses/by/4.0/");
      expect(johnson).toContain("Source: Lexicons of Early Modern English");
      expect(johnson).toContain("leme.library.utoronto.ca/lexicons/1345/");
      const other = footer({ ...meta, id: "demo", licence: "CC BY 4.0" });
      expect(other).not.toContain("Lancashire");
    });
  },
);

describe("word links in the lists", () => {
  const meta = {
    id: "d",
    top_used: [["a/b", 3]],
    content: {
      top_used: [['<i>"x"', 2]],
      largest_cliques: [["..", "a b"]],
    },
    largest_cliques: [["..", "a b"]],
  } as unknown as Meta;

  it("links each word to its page and escapes the text", () => {
    expect(ranks(meta, true)).toContain('<a href="/d/a%2Fb">a/b</a>');
    expect(ranks(meta, false)).toContain(
      '<a href="/d/%3Ci%3E%22x%22">&lt;i&gt;&quot;x&quot;</a>',
    );
  });

  it("encodes dot-only words so they stay one path segment", () => {
    expect(rings(meta, false)).toBe(
      '<li><a href="/d/%2E%2E">..</a>, <a href="/d/a%20b">a b</a></li>',
    );
  });
});
