// Collects candidate project images without any AI involvement:
//  0. imports the curated media inventory (data/media/media_assets_2026.csv): legacy
//     bemarker.net uploads and validated official images, skipping DROP_* rows
//  1. scrapes the project's own source pages (og:image, <img>, srcset, linked .jpg/.png/.webp)
//  2. optionally runs a Google image search when GOOGLE_CSE_KEY + GOOGLE_CSE_ID are set
// Downloads, drops small/duplicate files, resizes to max 2560px WebP, files each image into
// media/projects/<slug>/<category>/ and records its source in media/manifest.json.
// Needs `sharp` (installed by the GitHub workflow).
//
// Usage: node scripts/fetch-media.mjs [--pilot] [--ids BM-001] [--max 25] [--min 1200]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { inventoryFor } from './lib/media-inventory.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const MAX = Number(arg('--max', 25));
const MIN = Number(arg('--min', 1000));
const projects = JSON.parse(fs.readFileSync('src/data/projects.json', 'utf8'));
let ids = arg('--ids', null)?.split(',');
if (args.includes('--pilot')) ids = JSON.parse(fs.readFileSync('docs/pilot/pilot.json', 'utf8')).projects;
const targets = ids ? projects.filter((p) => ids.includes(p.id)) : projects;

const MANIFEST = 'media/manifest.json';
const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : {};
const UA = 'Mozilla/5.0 (compatible; DueDiligenceMediaBot/1.0; +https://duediligence-re.com)';
const get = (url, ms = 20000) => fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(ms) });

const CATEGORIES = [
  ['masterplan', /master\s*-?plan|site-?plan|layout|ماستر/i],
  ['floorplans', /floor\s*-?plan|unit-?plan|typical|مسقط/i],
  ['interior', /interior|living|bedroom|kitchen|bath|reception|داخلي/i],
  ['amenities', /amenit|pool|club|gym|lagoon|park|landscape|beach/i],
  ['developer', /logo|developer|brand/i],
  ['exterior', /exterior|facade|aerial|view|render|building|villa|tower/i],
];
const categorize = (hint) => (CATEGORIES.find(([, re]) => re.test(hint)) ?? ['unsorted'])[0];
const JUNK = /logo-|icon|sprite|avatar|placeholder|favicon|banner-ad|whatsapp|facebook|instagram|\.svg|\.gif|thumb|-\d{2,3}x\d{2,3}\./i;

function candidatesFromHtml(html, base) {
  const out = [];
  const abs = (u) => { try { return new URL(u.replace(/&amp;/g, '&'), base).href; } catch { return null; } };
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)/gi)) out.push({ url: abs(m[1]), hint: 'hero og' });
  for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
    const a = m[1];
    const alt = (a.match(/alt=["']([^"']*)/i) || [])[1] || '';
    const srcset = (a.match(/(?:data-)?srcset=["']([^"']+)/i) || [])[1];
    const best = srcset ? srcset.split(',').map((s) => s.trim().split(/\s+/)).sort((x, y) => parseInt(y[1]) - parseInt(x[1]))[0][0] : null;
    const src = best || (a.match(/(?:data-src|data-lazy-src|src)=["']([^"']+)/i) || [])[1];
    if (src) out.push({ url: abs(src), hint: `${alt} ${src}` });
  }
  for (const m of html.matchAll(/href=["']([^"']+\.(?:jpe?g|png|webp))["']/gi)) out.push({ url: abs(m[1]), hint: m[1] });
  for (const m of html.matchAll(/href=["']([^"']+\.pdf)["']/gi)) out.push({ url: abs(m[1]), hint: `brochure ${m[1]}`, pdf: true });
  return out.filter((c) => c.url && /^https?:/.test(c.url) && !JUNK.test(c.url));
}

async function searchImages(p) {
  const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_ID;
  if (!key || !cx) return [];
  const q = `${p.name.en} ${p.developer} ${p.area.en}`;
  const url = `https://www.googleapis.com/customsearch/v1?key=${key}&cx=${cx}&searchType=image&imgSize=xlarge&num=10&q=${encodeURIComponent(q)}`;
  try {
    const j = await (await get(url)).json();
    return (j.items || []).map((i) => ({ url: i.link, hint: `${i.title} search`, page: i.image?.contextLink }));
  } catch { return []; }
}

for (const p of targets) {
  const dir = path.join('media/projects', p.slug);
  const entry = (manifest[p.id] ??= {});
  const seen = new Set(Object.values(entry).flat().map((a) => a.sha1));
  let saved = Object.values(entry).flat().length;
  const pages = [p.source.primary, p.source.secondary].filter((u) => /^https?:\/\//.test(u));
  let cands = inventoryFor(p);
  for (const page of pages) {
    try { const r = await get(page); if (r.ok) cands.push(...candidatesFromHtml(await r.text(), page).map((c) => ({ ...c, page }))); } catch {}
  }
  cands.push(...(await searchImages(p)));
  cands = [...new Map(cands.map((c) => [c.url, c])).values()];

  for (const c of cands) {
    if (saved >= MAX) break;
    try {
      const res = await get(c.url, 30000);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
      if (seen.has(sha1)) continue;
      seen.add(sha1);
      let category, file, width = null, height = null;
      if (c.pdf || /pdf/.test(res.headers.get('content-type') || '')) {
        if (buf.length > 25e6) continue;
        category = 'brochure';
        file = path.join(dir, category, `${sha1.slice(0, 10)}.pdf`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
      } else {
        const meta = await sharp(buf).metadata();
        if (Math.max(meta.width || 0, meta.height || 0) < MIN) continue;
        category = /hero/.test(c.hint) && !(entry.hero?.length) ? 'hero' : categorize(c.hint);
        file = path.join(dir, category, `${sha1.slice(0, 10)}.webp`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const out = await sharp(buf).rotate().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(file);
        width = out.width; height = out.height;
      }
      (entry[category] ??= []).push({ file: path.relative('media', file), source: c.url, page: c.page, sha1, width, height, decision: c.decision ?? 'SCRAPED', sourceType: c.sourceType ?? (c.hint.endsWith('search') ? 'SEARCH' : 'SOURCE_PAGE'), fetchedAt: new Date().toISOString().slice(0, 10), reviewed: false });
      saved++;
    } catch {}
  }
  console.log(`${p.id} ${p.slug}: ${cands.length} candidates, ${saved} assets`);
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}
