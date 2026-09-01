import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Task item: "wrangler cron is every minute". wrangler.jsonc contains `//`
 * comments (JSONC, not plain JSON) — rather than a full JSONC parser, this
 * just regex-extracts the `crons` array's own literal value directly,
 * which is robust to comments anywhere else in the file.
 */
describe("wrangler.jsonc — cron trigger (task: wire watcher into scheduler)", () => {
  it("fires every minute", () => {
    const raw = readFileSync(join(__dirname, "..", "..", "..", "wrangler.jsonc"), "utf8");
    const match = raw.match(/"crons"\s*:\s*(\[[^\]]*\])/);

    expect(match).not.toBeNull();
    expect(JSON.parse(match![1])).toEqual(["* * * * *"]);
  });
});
