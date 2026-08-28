"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

interface DealImageProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * A real product image that quietly disappears on load failure, letting the
 * parent's always-present category-tint placeholder show through underneath
 * instead of a broken-image icon.
 *
 * Isolated as its own client component — the smallest possible "use client"
 * boundary — so DealCard itself stays a server component. No image
 * optimization/proxy pipeline is being started here; this is a plain `<img>`
 * with a fallback, not `next/image`.
 *
 * Stays `opacity-0` until `onLoad` actually fires. A plain `<img>` renders
 * its `alt` text as visible fallback content the instant it's mounted,
 * before the browser knows whether the request will succeed or fail — on a
 * slow or unreachable image URL (e.g. this project's current fixture image
 * URLs) that alt text would otherwise sit as raw overlapping text on top of
 * the card for as long as the request is pending, not just after a genuine
 * failure. Hiding it until `onLoad` means the category-tint placeholder is
 * the only thing visible for that whole window, and the image only appears
 * once it's actually ready to show.
 */
export function DealImage({ src, alt, className }: DealImageProps) {
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");

  if (status === "failed") {
    return null;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- deliberately plain <img>; no remote-image pipeline yet.
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className={cn(className, status === "loaded" ? "opacity-100" : "opacity-0", "transition-opacity duration-200")}
      onLoad={() => setStatus("loaded")}
      onError={() => setStatus("failed")}
    />
  );
}
