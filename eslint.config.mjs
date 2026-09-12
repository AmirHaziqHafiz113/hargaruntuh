import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // eslint-config-next sets this rule to "warn" with no options, so a
      // leading underscore isn't recognized as "intentionally unused" by
      // default. Server Actions bound via useActionState must keep the
      // `(prevState, formData)` tail of their signature even when a given
      // action doesn't read them (see src/lib/admin/deals/actions.ts) — this
      // is the standard, widely-used convention for exactly that case. The
      // rule stays a "warn" and still flags any unprefixed unused variable
      // normally; only the underscore-prefix escape hatch is added.
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // This project builds via Vinext (`npm run build:vinext`), not stock
    // Next.js — its build output lands in `dist/`, a directory the
    // upstream eslint-config-next ignore list has never heard of. Without
    // this, `npx eslint` (or `.`) run any time AFTER a local build picks
    // up generated/minified build artifacts and reports dozens of fake
    // errors that have nothing to do with the actual source — exactly the
    // kind of "missing shared config after a tooling change" surprise
    // this project's stability hardening work is about (found while
    // building scripts/verify-release.mjs).
    "dist/**",
  ]),
]);

export default eslintConfig;
