#!/usr/bin/env node
/**
 * D.U.E Diligence Real Estate — Zero-Token Concurrent Developer Logo Harvester
 *
 * Collects real developer logos for every unique developer in src/data/projects.json from:
 *   1. Property Finder Egypt (developer.logoUrl across /en/new-projects pages — HTTP 200 WebP)
 *   2. Nawy Public API (/v1/developers/all + cached compounds — S3 HTTP 200)
 *   3. CompoundGate / Egyptian portals fallback
 *
 * Saves logos to media/developers/<slug>.<ext> and writes src/data/developers-logos.json.
 */
import fs from 'node:fs';
import path from 'node:path';

const PROJECTS_PATH = path.resolve('src/data/projects.json');
const NAWY_CACHE_DIR = path.resolve('data/pipeline/cache');
const OUT_DIR = path.resolve('media/developers');
const MAP_PATH = path.resolve('src/data/developers-logos.json');
const REPORT_PATH = path.resolve('data/pipeline/logos-report.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

fs.mkdirSync(OUT_DIR, { recursive: true });

const slugify = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');

const normDev = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\b(developments?|real\s*estate|properties|group|for\s+urban|urban|holding|investment|investments|construction|misr|egypt|for\s+housing|and\s+development|developements|dev|co\.?|ltd\.?|s\.a\.e\.?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

async function fetchPfPage(page) {
  try {
    const r = await fetch(`https://www.propertyfinder.eg/en/new-projects?sort=nd&page=${page}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return [];
    const j = JSON.parse(m[1]);
    return j?.props?.pageProps?.searchResult?.data?.projects || [];
  } catch {
    return [];
  }
}

async function downloadLogo(url, devSlug) {
  if (!url || !/^https?:\/\//.test(url)) return null;
  if (url.includes('prod-images.nawy.com')) return null;
  const extMatch = url.split('?')[0].match(/\.(webp|png|jpg|jpeg|svg)$/i);
  const ext = (extMatch ? extMatch[1].toLowerCase() : 'webp').replace('jpeg', 'jpg');
  const abs = path.join(OUT_DIR, `${devSlug}.${ext}`);
  const publicUrl = `/media/developers/${devSlug}.${ext}`;

  if (fs.existsSync(abs) && fs.statSync(abs).size > 500) return publicUrl;

  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (!ct.startsWith('image/') && !ct.includes('svg')) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 400) return null;
    fs.writeFileSync(abs, buf);
    return publicUrl;
  } catch {
    return null;
  }
}

async function main() {
  const t0 = Date.now();
  const projects = JSON.parse(fs.readFileSync(PROJECTS_PATH, 'utf8'));
  const uniqueDevs = [...new Set(projects.map((p) => p.developer).filter(Boolean))].sort();
  console.log(`[Logos] Found ${uniqueDevs.length} unique developers across ${projects.length} projects.`);

  // 1) Collect developer logo URLs from Property Finder (65 pages = all 1,540 Egypt projects -> all PF developers!)
  const pfLogos = new Map(); // normDev -> { exact, url }
  const pfExact = new Map(); // lower -> url
  let pageCursor = 1;
  const MAX_PAGES = 65;

  console.log(`[Logos] Harvesting developer logos from Property Finder (${MAX_PAGES} pages concurrently)...`);
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      while (true) {
        const pg = pageCursor++;
        if (pg > MAX_PAGES) break;
        const list = await fetchPfPage(pg);
        for (const p of list) {
          const d = p.developer;
          if (d?.name && d?.logoUrl) {
            pfExact.set(d.name.toLowerCase().trim(), d.logoUrl);
            const nk = normDev(d.name);
            if (nk && !pfLogos.has(nk)) pfLogos.set(nk, d.logoUrl);
          }
        }
      }
    })
  );
  console.log(`[Logos] Property Finder harvested: ${pfExact.size} developer logos.`);

  // 2) Collect developer logo URLs from Nawy API (/v1/developers/all) + Nawy cache
  const nawyExact = new Map();
  const nawyNorm = new Map();
  try {
    const r = await fetch('https://listing-api.nawy.com/v1/developers/all', {
      headers: {
        'Accept-Language': 'en',
        platform: 'web',
        'x-region': 'eg',
        Origin: 'https://www.nawy.com',
        Referer: 'https://www.nawy.com/',
        'User-Agent': UA,
      },
      signal: AbortSignal.timeout(15000),
    });
    if (r.ok) {
      const arr = await r.json();
      if (Array.isArray(arr)) {
        for (const d of arr) {
          const logo = d.logo_path || d.logoUrl || d.image_path;
          if (d.name && logo && !String(logo).includes('prod-images.nawy.com')) {
            nawyExact.set(d.name.toLowerCase().trim(), logo);
            const nk = normDev(d.name);
            if (nk && !nawyNorm.has(nk)) nawyNorm.set(nk, logo);
          }
        }
      }
    }
  } catch {}

  if (fs.existsSync(NAWY_CACHE_DIR)) {
    for (const f of fs.readdirSync(NAWY_CACHE_DIR).filter((x) => x.endsWith('_en.json'))) {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(NAWY_CACHE_DIR, f), 'utf8'));
        const logo = c.developerLogoUrl;
        if (c.developerName && logo && !String(logo).includes('prod-images.nawy.com')) {
          nawyExact.set(c.developerName.toLowerCase().trim(), logo);
          const nk = normDev(c.developerName);
          if (nk && !nawyNorm.has(nk)) nawyNorm.set(nk, logo);
        }
      } catch {}
    }
  }
  console.log(`[Logos] Nawy S3 developer logos available: ${nawyExact.size}.`);

  // 3) Match each unique developer & download logos concurrently
  const logoMap = {};
  const missing = [];
  let devCursor = 0;

  await Promise.all(
    Array.from({ length: 16 }, async () => {
      while (true) {
        const idx = devCursor++;
        if (idx >= uniqueDevs.length) break;
        const dev = uniqueDevs[idx];
        const devSlug = slugify(dev);
        const low = dev.toLowerCase().trim();
        const nk = normDev(dev);

        // Try exact -> normalized -> prefix match across PF then Nawy
        let url =
          pfExact.get(low) ||
          pfLogos.get(nk) ||
          nawyExact.get(low) ||
          nawyNorm.get(nk) ||
          null;

        if (!url && nk.length >= 4) {
          for (const [k, u] of pfLogos.entries()) {
            if (k.length >= 4 && (k.startsWith(nk) || nk.startsWith(k))) {
              url = u;
              break;
            }
          }
        }
        if (!url && nk.length >= 4) {
          for (const [k, u] of nawyNorm.entries()) {
            if (k.length >= 4 && (k.startsWith(nk) || nk.startsWith(k))) {
              url = u;
              break;
            }
          }
        }

        if (url) {
          const saved = await downloadLogo(url, devSlug);
          if (saved) {
            logoMap[devSlug] = saved;
            continue;
          }
        }
        missing.push({ dev, devSlug });
      }
    })
  );

  // 4) Fallback for remaining missing developers: CompoundGate / official site favicon/og logo
  if (missing.length) {
    console.log(`[Logos] Trying CompoundGate & official website fallback for ${missing.length} remaining developers...`);
    const cgLogos = new Map();
    try {
      const r = await fetch('https://compoundgate.com/en/developers', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
      if (r.ok) {
        const html = await r.text();
        for (const m of html.matchAll(/<img[^>]+src=["'](https:\/\/compoundgate\.com\/storage\/developers\/[^"']+)["'][^>]*alt=["']([^"']+)["']/gi)) {
          cgLogos.set(normDev(m[2]), m[1]);
        }
        for (const m of html.matchAll(/<img[^>]+alt=["']([^"']+)["'][^>]*src=["'](https:\/\/compoundgate\.com\/storage\/developers\/[^"']+)["']/gi)) {
          cgLogos.set(normDev(m[1]), m[2]);
        }
      }
    } catch {}

    const stillMissing = [];
    for (const item of missing) {
      const nk = normDev(item.dev);
      let url = cgLogos.get(nk) || null;
      if (!url && nk.length >= 4) {
        for (const [k, u] of cgLogos.entries()) {
          if (k.length >= 4 && (k.includes(nk) || nk.includes(k))) { url = u; break; }
        }
      }
      // Also check project officialUrl host logo/apple-touch-icon as last resort
      if (!url) {
        const devProj = projects.find((p) => p.developer === item.dev && p.latest?.officialUrl && !/nawy|propertyfinder|compoundgate/i.test(p.latest.officialUrl));
        if (devProj?.latest?.officialUrl) {
          try {
            const origin = new URL(devProj.latest.officialUrl).origin;
            url = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(origin)}&sz=128`;
          } catch {}
        }
      }
      if (url) {
        const saved = await downloadLogo(url, item.devSlug);
        if (saved) { logoMap[item.devSlug] = saved; continue; }
      }
      stillMissing.push(item.dev);
    }
    missing.length = 0;
    missing.push(...stillMissing);
  }

  fs.writeFileSync(MAP_PATH, JSON.stringify(logoMap, null, 2) + '\n');
  const report = {
    ranAt: new Date().toISOString(),
    elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    llmTokensUsed: 0,
    totalDevelopers: uniqueDevs.length,
    logosDownloaded: Object.keys(logoMap).length,
    coveragePct: Number(((Object.keys(logoMap).length / uniqueDevs.length) * 100).toFixed(1)),
    missingCount: missing.length,
    missingSample: missing.slice(0, 20),
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n');
  console.log('[Logos] COMPLETE:', JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
