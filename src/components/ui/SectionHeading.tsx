import Link from "next/link";

interface SectionHeadingProps {
  title: string;
  description?: string;
  /** Optional "see all" style link on the right. */
  actionLabel?: string;
  actionHref?: string;
  headingId?: string;
}

export function SectionHeading({
  title,
  description,
  actionLabel,
  actionHref,
  headingId,
}: SectionHeadingProps) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div>
        <h2
          id={headingId}
          className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl"
        >
          {title}
        </h2>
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
