import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";

const steps = [
  {
    title: "Kami pantau harga",
    body: "Harga dari kedai online Malaysia disemak berterusan supaya price drop sebenar tak terlepas.",
  },
  {
    title: "Kami sahkan diskaun",
    body: "Harga asal dibanding dengan sejarah harga. Diskaun palsu tak layak masuk senarai.",
  },
  {
    title: "Anda beli pada harga runtuh",
    body: "Klik terus ke kedai asal, lengkap dengan harga semasa dan jumlah jimat anda.",
  },
];

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="how-it-works-heading"
          title="How HargaRuntuh Works"
          description="Tiga langkah mudah, tiada kerja tambahan untuk anda."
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
