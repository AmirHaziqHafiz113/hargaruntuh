import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";

export function NewsletterSection() {
  return (
    <section
      id="deal-alerts"
      aria-labelledby="deal-alerts-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <div className="rounded-2xl border border-line bg-ink-900 px-6 py-10 sm:px-10">
          <div className="max-w-2xl">
            <h2
              id="deal-alerts-heading"
              className="text-xl font-bold tracking-tight text-white sm:text-2xl"
            >
              Dapat deal alert sebelum orang lain
            </h2>
            <p className="mt-2 text-sm text-white/70">
              Satu email sehari. Hanya price drop yang betul-betul berbaloi.
            </p>

            {/* Placeholder form — no submission handling in this phase. */}
            <form className="mt-6 flex flex-col gap-3 sm:flex-row">
              <label htmlFor="deal-alert-email" className="sr-only">
                Alamat email
              </label>
              <input
                id="deal-alert-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="nama@email.com"
                aria-describedby="deal-alert-note"
                className="h-11 w-full rounded-lg border border-white/15 bg-white/10 px-4 text-sm text-white placeholder:text-white/50 focus:border-white/40 sm:max-w-sm"
              />
              <Button type="submit" className="sm:w-auto">
                Langgan Alert
              </Button>
            </form>

            <p id="deal-alert-note" className="mt-3 text-xs text-white/50">
              Percuma. Berhenti langgan bila-bila masa.
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}
