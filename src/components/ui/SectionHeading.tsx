import Link from "next/link";

interface SectionHeadingProps {
  title: string;
  description?: string;
  /** Optional "see all" style link on the right. */
  actionLabel?: string;
  actionHref?: string;
  headingId?: string;
  /**
   * Defaults to "h2" — the correct level for a subsection heading on a page
   * that already has its own `<h1>` elsewhere (e.g. every homepage section,
   * where HeroSection owns the page's `<h1>`). Pass "h1" when this IS the
   * page's own primary heading (e.g. /deals, /products, /search,
   * /category/[slug], /marketplace/[slug] — none of which render any other
   * `<h1>`) — same visual size either way, this only changes semantics.
   */
  level?: "h1" | "h2";
}

export function SectionHeading({
  title,
  description,
  actionLabel,
  actionHref,
  headingId,
  level = "h2",
}: SectionHeadingProps) {
  const Heading = level;

  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div>
        <Heading
          id={headingId}
          className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl"
        >
          {title}
        </Heading>
        {description ? (
          <p className="mt-1 text-sm text-ink-500">{description}</p>
        ) : null}
      </div>

      {actionLabel && actionHref ? (
        <Link
          href={actionHref}
          className="text-sm font-semibold text-brand-600 hover:text-brand-700"
        >
          {actionLabel}
          <span aria-hidden="true"> &rarr;</span>
        </Link>
      ) : null}
    </div>
  );
}
