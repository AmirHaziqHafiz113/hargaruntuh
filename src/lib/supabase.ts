import { createClient } from "@supabase/supabase-js";
import { meteredFetch } from "@/lib/observability/request-meter";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabasePublishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl) {
  throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL");
}

if (!supabasePublishableKey) {
  throw new Error("Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
}

export const supabase = createClient(
  supabaseUrl,
  supabasePublishableKey,
  // Counted when inside a metered invocation; a plain pass-through otherwise — see request-meter.ts.
  { global: { fetch: meteredFetch } }
);