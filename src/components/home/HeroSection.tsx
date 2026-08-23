import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { marketplaces } from "@/config/marketplaces";

const stats = [
  { value: "12,400+", label: "Deal dipantau" },
  { value: "8", label: "Kategori popular" },
  { value: "24/7", label: "Kemas kini harga" },
];

export function HeroSection() {
  return (
    <section className="border-b border-line bg-surface">
      <Container className="py-12 sm:py-16 lg:py-20">
        <div className="max-w-3xl">
          <p className="mb-3 inline-flex items-center rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
            Malaysia&rsquo;s deal discovery platform
          </p>

          <h1 className="text-3xl font-extrabold tracking-tight text-balance text-ink-900 sm:text-5xl">
            Harga Runtuh.{" "}
            <span className="text-brand-500">Jangan Bayar Harga Penuh.</span>
          </h1>

          <p className="mt-4 max-w-2xl text-base text-pretty text-ink-500 sm:text-lg">
            Cari deal, price drop dan promosi terbaik dari kedai online Malaysia
            &mdash; semua dalam satu tempat.
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="#latest-deals" size="lg">
              Cari Deal
            </ButtonLink>
            <ButtonLink href="#trending" variant="secondary" size="lg">
              Lihat Trending
            </ButtonLink>
          </div>
        </div>

        <dl className="mt-10 grid max-w-2xl grid-cols-3 gap-4 border-t border-line pt-6">
          {stats.map((stat) => (
            <div key={stat.label}>
              <dt className="sr-only">{stat.label}</dt>
              <dd className="text-xl font-extrabold text-ink-900 tabular-nums sm:text-2xl">
                {stat.value}
              </dd>
              <p className="mt-0.5 text-xs text-ink-500 sm:text-sm">
                {stat.label}
              </p>
            </div>
          ))}
        </dl>

        <p className="mt-6 text-xs text-ink-400">
          Akan datang:{" "}
          {Object.values(marketplaces)
            .filter((marketplace) => marketplace.id !== "other")
            .map((marketplace) => marketplace.label)
            .join(" · ")}{" "}
          &amp; kedai online Malaysia yang lain.
        </p>
      </Container>
    </section>
  );
}
