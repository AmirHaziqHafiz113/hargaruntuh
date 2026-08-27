import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import type { Dictionary } from "@/i18n/get-dictionary";

interface HowItWorksSectionProps {
  dictionary: Dictionary;
}

export function HowItWorksSection({ dictionary }: HowItWorksSectionProps) {
  const steps = [
    { title: dictionary.home.step1Title, body: dictionary.home.step1Body },
    { title: dictionary.home.step2Title, body: dictionary.home.step2Body },
    { title: dictionary.home.step3Title, body: dictionary.home.step3Body },
  ];

  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="how-it-works-heading"
          title={dictionary.home.howItWorksTitle(siteConfig.name)}
          description={dictionary.home.howItWorksDescription}
        />

        <ol className="grid gap-3 sm:gap-4 md:grid-cols-3">
          {steps.map((step, index) => (
            <li
              key={step.title}
              className="rounded-xl border border-line bg-surface p-5"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-sm font-extrabold text-brand-600 tabular-nums">
                {index + 1}
              </span>
              <h3 className="mt-4 text-base font-semibold text-ink-900">
                {step.title}
              </h3>
              <p className="mt-1.5 text-sm text-ink-500">{step.body}</p>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}
