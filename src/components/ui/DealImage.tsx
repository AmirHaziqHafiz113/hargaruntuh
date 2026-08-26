"use client";

import { useState } from "react";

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
 */
export function DealImage({ src, alt, className }: DealImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return null;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- deliberately plain <img>; no remote-image pipeline yet.
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
