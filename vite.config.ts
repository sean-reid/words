/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { devData } from "./scripts/dev-data.ts";

export default defineConfig({
  plugins: [
    devData(process.env.WORDS_DATA ?? "node_modules/.cache/words-data"),
  ],
  build: { target: "es2023", assetsInlineLimit: 0 },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    globalSetup: ["tests/unit/global-setup.ts"],
  },
});
