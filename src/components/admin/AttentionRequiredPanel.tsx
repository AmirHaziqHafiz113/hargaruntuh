import Link from "next/link";

import { AdminCard } from "@/components/admin/ui/AdminCard";
import { Badge } from "@/components/ui/Badge";
import type { AttentionItem } from "@/lib/admin/types";

interface AttentionRequiredPanelProps {
  items: AttentionItem[];
}

/**
 * Admin IA cleanup, section 5B: "only show this block when something
 * actually needs attention." Renders nothing at all when `items` is empty —
 * the caller (Dashboard page) is expected to conditionally render this
 * component only when deriveAttentionItems (src/lib/admin/dashboard.ts)
 * returned at least one item; this component ALSO returns null on an empty
 * list itself, so it's safe even if a future caller forgets that check.
 */
export function AttentionRequiredPanel({ items }: AttentionRequiredPanelProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <AdminCard title="Attention Required" className="border-warn-600/40 bg-warn-50/40">
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={item.href}
              className="flex items-start justify-between gap-3 rounded-lg p-2 hover:bg-surface"
            >
              <span>
                <span className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                  <Badge tone="warn">Attention</Badge>
                  {item.label}
                </span>
                <span className="mt-0.5 block text-xs text-ink-500">{item.description}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </AdminCard>
  );
}
