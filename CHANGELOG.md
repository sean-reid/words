# Changelog

## [0.2.0](https://github.com/sean-reid/words/compare/words-v0.1.0...words-v0.2.0) (2026-12-13)


### Features

* **wordgraph:** add the Shuowen Jiezi ([#23](https://github.com/sean-reid/words/issues/23)) ([0f47796](https://github.com/sean-reid/words/commit/0f47796a99daac4045cde7eb1a4144aa156bae81))
* **wordgraph:** add Toki Pona and per-language matching ([#21](https://github.com/sean-reid/words/issues/21)) ([0a858ff](https://github.com/sean-reid/words/commit/0a858ff61cd925025fc99baaa816b8a57849bd08))


### Bug Fixes

* **app:** keep each dictionary link on one line on phones ([#25](https://github.com/sean-reid/words/issues/25)) ([e5c50be](https://github.com/sean-reid/words/commit/e5c50be5d3b1197d62c969b432b92a1bacb289b3))
* **worker:** name the cache outcome on data responses ([#24](https://github.com/sean-reid/words/issues/24)) ([6ae9f3d](https://github.com/sean-reid/words/commit/6ae9f3d2f45b323b98446150adeaf120cdc3bcde))

## 0.1.0 (2026-12-13)


### Features

* add the worker and site shell ([9a140e7](https://github.com/sean-reid/words/commit/9a140e734f623d2fa5237c6038ec9553978bdba4))
* **app:** add a favicon and touch icon ([#13](https://github.com/sean-reid/words/issues/13)) ([eb3d053](https://github.com/sean-reid/words/commit/eb3d053edf3c009fc74eab7faabb6293eef767fe))
* **app:** add the shell, summary page and dictionary index ([#12](https://github.com/sean-reid/words/issues/12)) ([07b7746](https://github.com/sean-reid/words/commit/07b77467ed12929ee21c45a40b148fd50e6d7afa))
* **app:** wire the map, word view, search and path finder into the shell ([#16](https://github.com/sean-reid/words/issues/16)) ([f289772](https://github.com/sean-reid/words/commit/f289772aa27d57e11d8e97750edb34505930bcbe))
* **map:** render the dictionary map in WebGL ([#11](https://github.com/sean-reid/words/issues/11)) ([fc5765b](https://github.com/sean-reid/words/commit/fc5765b1b02e7fb7b51ecfa0824a30faf2d309a7))
* **ui:** add the word view, search and path finder ([#10](https://github.com/sean-reid/words/issues/10)) ([a997e08](https://github.com/sean-reid/words/commit/a997e08ab20ca768df672ed4f21a50330b5b2994))
* **wordgraph:** build the definition graph and its metrics for Webster 1913 ([#3](https://github.com/sean-reid/words/issues/3)) ([10f48f4](https://github.com/sean-reid/words/commit/10f48f4c236c3aa3901bf2d67375c4542342f008))
* **wordgraph:** match headwords by case and seed the lemmatizer ([#9](https://github.com/sean-reid/words/issues/9)) ([067f520](https://github.com/sean-reid/words/commit/067f520df4195276197e5272988901755d1e080e))
* **wordgraph:** parse English Wiktionary from kaikki ([#7](https://github.com/sean-reid/words/issues/7)) ([48b4191](https://github.com/sean-reid/words/commit/48b41913597a1e0696230def36fec8442c09abbe))
* **wordgraph:** parse Princeton WordNet 3.1 ([#5](https://github.com/sean-reid/words/issues/5)) ([1833ff4](https://github.com/sean-reid/words/commit/1833ff4ac16e5d9248b88da716ae0b86b776520c))
* **wordgraph:** write the versioned data format ([#6](https://github.com/sean-reid/words/issues/6)) ([08d3c7d](https://github.com/sean-reid/words/commit/08d3c7d927aa6e62e2849ca840e19d303cab69da))
* **worker:** serve graph data from R2 ([#4](https://github.com/sean-reid/words/issues/4)) ([9147491](https://github.com/sean-reid/words/commit/91474912239c4ec55214bec1ef083b95e1da20b1))


### Bug Fixes

* **ci:** deploy only the commit main points at ([#19](https://github.com/sean-reid/words/issues/19)) ([45a579c](https://github.com/sean-reid/words/commit/45a579ca900f8b13f1a2f5fe23aa1a42570e8034))
* **data:** check the published file names, not a count ([#14](https://github.com/sean-reid/words/issues/14)) ([a08086b](https://github.com/sean-reid/words/commit/a08086b7ebf2377ab1c83cb91225271a42e2c4c6))
* **worker:** keep data files gzipped on cache hits ([#18](https://github.com/sean-reid/words/issues/18)) ([891c441](https://github.com/sean-reid/words/commit/891c441106eeda025ae71402e82f899031c3fb05))


### Performance

* **data:** serve dictionary files compressed ([#15](https://github.com/sean-reid/words/issues/15)) ([348886e](https://github.com/sean-reid/words/commit/348886e7bdf27e5c417ed9018731e5bab4fe66f6))
