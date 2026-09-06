import path from "node:path";

import { defineConfig } from "vitest/config";

const rootDir = import.meta.dirname;

/**
 * Minimal, dependency-light config for the pure-logic unit tests under
 * src/**\/*.test.ts. No React rendering is tested here (no jsdom, no
 * @testing-library/react) — only plain TypeScript decision/policy modules,
 * so a Node environment is all that's needed.
 *
 * The "server-only" alias exists because a handful of tested modules import
 * it (see the task's own "registry + runner modules must remain
 * server-only" requirement) — see test/stubs/server-only.ts for why plain
 * Node resolution needs the help.
 *
 * `tools/shopee-capture-extension/**\/*.test.js` is a second, independent
 * suite for the standalone browser-extension package (not part of the
 * Next.js app) — its DOM-fixture tests opt into `jsdom` per-file via a
 * `// @vitest-environment jsdom` docblock rather than switching this whole
 * config's default environment, since every src/ test stays plain Node.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "./src"),
      "server-only": path.resolve(rootDir, "./test/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tools/shopee-capture-extension/**/*.test.js"],
  },
});
