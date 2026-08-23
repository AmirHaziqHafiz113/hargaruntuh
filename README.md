# HargaRuntuh

**Malaysia's deal discovery platform.** Cari deal, price drop dan promosi terbaik
dari kedai online Malaysia — semua dalam satu tempat.

This repository currently contains the **application foundation only**: branding,
layout, design system and a static homepage built on mock data. There is no
database, no scraping, no authentication and no marketplace integration yet.

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Scripts

| Command         | Description                    |
| --------------- | ------------------------------ |
| `npm run dev`   | Start the development server   |
| `npm run build` | Production build               |
| `npm run start` | Serve the production build     |
| `npm run lint`  | ESLint                         |

## Structure

```text
src/
  app/           Routes, root layout, global styles
  components/
    home/        Homepage sections
    layout/      Site header, footer, logo
    ui/          Reusable primitives (Button, Badge, DealCard, …)
  config/        Site metadata, categories, marketplaces
  lib/           Formatting helpers, class utils, mock data
  types/         Domain types (Deal, Category, Marketplace, …)
```

## Notes for the next phase

- `src/lib/mock-data.ts` is placeholder data — swap it for a real source.
- `Deal.imageUrl` is always `null`; deal cards fall back to a category glyph.
- Marketplace support (Shopee, Lazada, TikTok Shop, Zalora) is modelled in
  `src/config/marketplaces.ts` as display metadata only.
- Header search and the deal-alert form are presentational; neither submits.
