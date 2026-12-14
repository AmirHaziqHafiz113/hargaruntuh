import "server-only";

import { createClient } from "@supabase/supabase-js";

import { meteredFetch } from "@/lib/observability/request-meter";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl) {
  throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL");
}

if (!supabaseSecretKey) {
  throw new Error("Missing SUPABASE_SECRET_KEY");
}

export const supabaseAdmin = createClient(
  supabaseUrl,
  supabaseSecretKey,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    // Counted by the per-invocation request meter (Cloudflare Workers Free). Injected explicitly: a patched
    // globalThis.fetch is NOT reliable in the bundled Worker — see src/lib/observability/request-meter.ts.
    global: { fetch: meteredFetch },
  }
);