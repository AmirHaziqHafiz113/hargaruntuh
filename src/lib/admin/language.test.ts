/**
 * A regression guard for task's own "admin must be English-only"
 * requirement — imports the exported English label dictionaries this
 * redesign introduced/rewrote and asserts none of them contain a known
 * Malay word. Not exhaustive (most per-page filter labels are local,
 * unexported consts — this task's own broad source-grep sweep, described
 * in the final report, is what actually verified the full admin surface),
 * but this keeps the shared, cross-page dictionaries (operations/imports
 * status displays, the one place several pages' badges/labels come from)
 * from silently regressing back to Malay.
 */

import { describe, expect, it } from "vitest";

import { EVENT_TYPE_LABELS, SCHEDULER_STATUS_DISPLAY, SEVERITY_DISPLAY } from "@/lib/admin/operations/status-display";
import { SOURCE_HEALTH_LABELS } from "@/lib/admin/imports/health";
import { statusBadgeTone } from "@/lib/admin/status-badge";

const KNOWN_MALAY_WORDS = [
  "Semua",
  "Tiada",
  "Sila",
  "Gagal",
  "Berjaya",
  "Dijadualkan",
  "Menunggu",
  "Diluluskan",
  "Diterbitkan",
  "Ditolak",
  "Dibatalkan",
  "Aktif",
  "Tidak Aktif",
  "Kesihatan",
  "Ralat",
  "Sumber",
  "Peristiwa",
  "Susun Ikut",
  "Halaman",
  "Cari",
  "Kosongkan",
  "Perlu Perhatian",
  "Sedang Berjalan",
  "Belum Pernah",
  "Dikonfigurasi",
  "Bersambung",
];

function assertNoMalayWords(label: string) {
  for (const word of KNOWN_MALAY_WORDS) {
    expect(label, `label "${label}" should not contain the Malay word "${word}"`).not.toContain(word);
  }
}

describe("admin language — EVENT_TYPE_LABELS is English", () => {
  it.each(Object.values(EVENT_TYPE_LABELS))("'%s' contains no known Malay word", (label) => {
    assertNoMalayWords(label);
  });
});

describe("admin language — SEVERITY_DISPLAY is English", () => {
  it.each(Object.values(SEVERITY_DISPLAY))("'$label' contains no known Malay word", ({ label }) => {
    assertNoMalayWords(label);
  });
});

describe("admin language — SCHEDULER_STATUS_DISPLAY is English", () => {
  it.each(Object.values(SCHEDULER_STATUS_DISPLAY))("'$label' contains no known Malay word", ({ label }) => {
    assertNoMalayWords(label);
  });
});

describe("admin language — SOURCE_HEALTH_LABELS is English", () => {
  it.each(Object.values(SOURCE_HEALTH_LABELS))("'%s' contains no known Malay word", (label) => {
    assertNoMalayWords(label);
  });
});

describe("admin language — statusBadgeTone's own vocabulary uses English status keys", () => {
  it("resolves the shared English status vocabulary without throwing", () => {
    const knownStatuses = [
      "active",
      "healthy",
      "connected",
      "published",
      "approved",
      "pending_review",
      "scheduled",
      "failed",
      "rejected",
      "running",
      "publishing",
      "inactive",
      "draft",
      "cancelled",
      "not_configured",
    ];

    for (const status of knownStatuses) {
      expect(() => statusBadgeTone(status)).not.toThrow();
    }
  });
});
