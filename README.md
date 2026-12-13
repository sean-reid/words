# words

Explore dictionaries as graphs, at [words.seanre.id](https://words.seanre.id). Every headword is a node, and an edge runs from each word used in a definition to the word it defines. Each dictionary gets a map of the whole graph, a view of any word's neighbourhood, and the structure underneath: the kernel of words that define one another, definition cycles, cliques, islands, and the words everything else rests on.

## Development

Requires Node 24.

```sh
npm install
npm run dev        # Vite dev server
npm test           # unit tests
npm run test:e2e   # Playwright against wrangler dev
```

## How it runs

One Cloudflare Worker serves the built site from its static assets, answers `/api/health`, and serves the graph data from R2. GitHub Actions deploys it when CI passes on main.

The code is MIT; graph data derived from each dictionary carries that dictionary's licence, stated on its page.
