import type { ReactNode } from "react";

import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import type { StaticContentPageCopy } from "@/i18n/messages/types";

interface StaticContentPageProps {
  content: StaticContentPageCopy;
  /** Extra content rendered after the standard sections — e.g. the Contact page's links to other pages. */
  children?: ReactNode;
}

/**
 * Shared shell for the simple footer-linked content pages (About, Contact,
 * Terms, Privacy, Affiliate Disclosure) — same header/footer as every other
 * public page (inherited from src/app/(public)/layout.tsx, not imported
 * here), same dark-theme tokens, one `<h1>` per page. A narrower inner
 * width than the site's usual max-w-7xl keeps long-form paragraphs readable.
 */
export function StaticContentPage({ content, children }: StaticContentPageProps) {
  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <div className="max-w-3xl">
          <SectionHeading level="h1" title={content.pageTitle} />

          <p className="text-sm text-ink-700">{content.intro}</p>

          <div className="mt-8 space-y-8">
            {content.sections.map((section) => (
              <div key={section.heading}>
                <h2 className="text-base font-bold text-ink-900">{section.heading}</h2>
                <p className="mt-2 text-sm text-ink-700">{section.body}</p>
              </div>
            ))}
          </div>

          {children ? <div className="mt-10 border-t border-line pt-6">{children}</div> : null}
        </div>
      </Container>
    </section>
  );
}
