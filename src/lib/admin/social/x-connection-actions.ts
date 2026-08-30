"use server";

/**
 * Admin-only X disconnect action for /admin/social's connection panel.
 * Same prelude shape as src/lib/admin/social/actions.ts's other actions:
 * requireAdmin() first, always. Unlike those actions, this never touches
 * `social_posts` — it only revokes the durable OAuth credential
 * (src/social/publishing/credentials/repository.ts).
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { revokeSocialProviderCredential } from "@/social/publishing/credentials/repository";

import type { SocialActionState } from "./types";

/**
 * Disconnects X locally: clears the encrypted access/refresh tokens and
 * stamps revoked_at (src/social/publishing/credentials/repository.ts#revokeSocialProviderCredential).
 * Publishing becomes unavailable the instant this commits —
 * DurableXAccessTokenProvider.getAccessToken() (src/social/providers/x/token-provider.ts)
 * reads the SAME repository lookup, which never returns a revoked row.
 *
 * Does NOT call X to revoke the token on X's own side — see
 * docs/social-publishing-setup.md for why no suitable official
 * revocation-endpoint behavior was confirmed for this task. This is a
 * Cheapskit-local disconnect only; the token remains valid on X's side
 * until it naturally expires.
 */
export async function disconnectXAction(
  _prevState: SocialActionState,
  _formData: FormData
): Promise<SocialActionState> {
  await requireAdmin();

  const outcome = await revokeSocialProviderCredential("x");

  if (outcome === "error") {
    return { status: "error", message: "Gagal memutuskan sambungan X. Sila cuba lagi." };
  }

  revalidatePath("/admin/social");

  return { status: "ok" };
}
