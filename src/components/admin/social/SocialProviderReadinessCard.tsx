import { Badge } from "@/components/ui/Badge";
import type { SocialProviderReadiness } from "@/social/publishing/readiness";

const PLATFORM_LABEL: Record<SocialProviderReadiness["platform"], string> = {
  x: "X",
  threads: "Threads",
};

function ConfiguredBadge({ configured }: { configured: boolean }) {
  return (
    <Badge tone={configured ? "save" : "neutral"}>
      {configured ? "Dikonfigurasi" : "Belum Dikonfigurasi"}
    </Badge>
  );
}

interface SocialProviderReadinessCardProps {
  readiness: SocialProviderReadiness[];
}

/**
 * Task 9 section 13 — a small, read-only readiness section: which
 * providers have credentials present, and whether the global publishing
 * switch is on. Never renders a token, secret, or any fragment of one —
 * getSocialProviderReadiness() (src/social/publishing/readiness.ts) only
 * ever hands this component booleans. No "test post" action here either.
 */
export function SocialProviderReadinessCard({ readiness }: SocialProviderReadinessCardProps) {
  const publishingEnabled = readiness[0]?.publishingEnabled ?? false;

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">Kesediaan Penerbitan</h2>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-ink-500">
        {readiness.map((entry) => (
          <p key={entry.platform} className="flex items-center gap-2">
            <span className="text-ink-900">{PLATFORM_LABEL[entry.platform]}</span>
            <ConfiguredBadge configured={entry.configured} />
          </p>
        ))}

        <p className="flex items-center gap-2">
          <span className="text-ink-900">Penerbitan Sosial</span>
          <Badge tone={publishingEnabled ? "save" : "neutral"}>
            {publishingEnabled ? "Diaktifkan" : "Dinyahaktifkan"}
          </Badge>
        </p>
      </div>
    </div>
  );
}
