import { CategoriesSection } from "@/components/home/CategoriesSection";
import { HeroSection } from "@/components/home/HeroSection";
import { HowItWorksSection } from "@/components/home/HowItWorksSection";
import { LatestDealsSection } from "@/components/home/LatestDealsSection";
import { NewsletterSection } from "@/components/home/NewsletterSection";
import { PriceDropsSection } from "@/components/home/PriceDropsSection";
import { TrendingDealsSection } from "@/components/home/TrendingDealsSection";

export default function HomePage() {
  return (
    <>
      <HeroSection />
      <TrendingDealsSection />
      <PriceDropsSection />
      <CategoriesSection />
      <LatestDealsSection />
      <HowItWorksSection />
      <NewsletterSection />
    </>
  );
}
