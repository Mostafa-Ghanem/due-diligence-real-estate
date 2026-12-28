# D.U.E Diligence Real Estate

Bilingual (English + Arabic `/ar/`) real-estate discovery platform built with Astro 5, TypeScript strict, and Cloudflare Pages/Workers.

## Identity & Baseline
- **Brand:** D.U.E Diligence Real Estate — obsidian (`#0F0F10`) & warm champagne gold (`#C8A57E` / `#9A7548`) visual identity
- **Stack:** Astro 5 + TypeScript strict + `@astrojs/cloudflare` + Zod schema validation
- **Catalog:** 131 baseline projects ready to expand with 200 additional projects ordered newest-to-oldest (`launchDate` / `launchOrder`)
- **Contact config:** Update `src/config/site.ts` with official domain, WhatsApp, phone, and CRM webhook endpoint

## Commands
```bash
npm install
npm run validate:content
npm run check
npm run build
npm run dev
```

## Deployment
Target: Cloudflare Pages (`wrangler.jsonc` -> `due-diligence-real-estate`). Configure the custom domain and update `site.url` in `src/config/site.ts` and `astro.config.mjs` before production cutover.
