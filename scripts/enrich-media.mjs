#!/usr/bin/env node
/**
 * D.U.E Diligence Real Estate — Zero-Token Multi-Source Gallery & Masterplan Enricher
 *
 * Enriches ALL projects in src/data/projects.json (new + existing) with:
 *   1. Official S3 Master Plans & brochures from Nawy cache (HTTP 200)
 *   2. Full project galleries & master plans from public Egyptian real-estate sources:
 *      - CompoundGate (sitemap match + full /storage/compounds/ gallery)
 *      - NewAqar WP REST API (strict title match + gallery & masterplan detection)
 *      - AqarRound WP REST API (strict title match + gallery & masterplan detection)
 *      - SelectHouse WP REST API (strict title match + gallery & masterplan detection)
 *
 * Runs Stage 2 (Source Discovery) and Stage 3 (Image Download) concurrently with 0 LLM tokens.
 *
 * Usage:
 *   node scripts/enrich-media.mjs [--min-gallery=6] [--max-gallery=8] [--concurrency=10] [--download-concurrency=16]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);
const MIN_GALLERY = Number(args['min-gallery'] ?? 6);
const MAX_GALLERY = Number(args['max-gallery'] ?? 8);
const SOURCE_CONCURRENCY = Number(args.concurrency ?? 10);
const DL_CONCURRENCY = Number(args['download-concurrency'] ?? 16);

const PROJECTS_PATH = path.resolve('src/data/projects.json');
const MANIFEST_PATH = path.resolve('media/manifest.json');
const CURATION_PATH = path.resolve('data/media/curation.json');
const CACHE_DIR = path.resolve('data/pipeline/cache');
const MEDIA_PROJECTS_DIR = path.resolve('media/projects');
const REPORT_PATH = path.resolve('data/pipeline/media-enrich-report.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MASTERPLAN_RE = /master[-_\s]?plan|masterplan|site[-_\s]?plan|layout|مخطط|ماستر\s*بلان/i;
const BAD_IMG_RE = /logo|icon|avatar|flag|sprite|favicon|whatsapp|phone|placeholder|author|profile|cropped-|android-chrome|apple-touch|og-default|-\d{2,3}x\d{2,3}\./i;

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();

function shortProjectName(name) {
  return String(name || '')
    .replace(/\s+in\s+.*$/i, '')
    .replace(/\s+by\s+.*$/i, '')
    .replace(/\s+في\s+.*$/i, '')
    .replace(/\s+من\s+.*$/i, '')
    .replace(/\s*[-–—|].*$/, '')
    .trim();
}

function titleMatchesProject(title, project) {
  const t = norm(title);
  if (!t) return false;
  const enShort = norm(shortProjectName(project.name.en));
  const arShort = norm(shortProjectName(project.name.ar));
  const stop = new Set(['compound', 'mall', 'tower', 'towers', 'city', 'new', 'cairo', 'north', 'coast', 'capital', 'zayed', 'october', 'sokhna', 'residence', 'resort', 'village', 'plaza', 'park', 'the', 'كمبوند', 'مول', 'قرية', 'مشروع', 'القاهرة', 'الجديدة', 'العاصمة', 'الادارية', 'الساحل', 'الشمالي', 'زايد', 'اكتوبر']);

  for (const cand of [enShort, arShort]) {
    if (!cand || cand.length < 3) continue;
    if (t.includes(cand)) return true;
    const words = cand.split(' ').filter((w) => w.length >= 3 && !stop.has(w));
    if (words.length >= 1 && words.every((w) => t.includes(w))) return true;
  }
  return false;
}

function extractImagesFromHtml(html) {
  const unescaped = String(html || '').replace(/\\\//g, '/');
  const gallery = [];
  const masterplan = [];
  const seen = new Set();

  // Inspect <img ...> tags first so we can check alt/class/src for masterplan
  for (const m of unescaped.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const srcM = tag.match(/(?:data-lazy-src|data-src|src)=["'](https?:\/\/[^"']+\.(?:webp|jpg|jpeg|png)(?:\?[^"']*)?)["']/i);
    if (!srcM) continue;
    const url = srcM[1].split('?')[0];
    if (seen.has(url) || BAD_IMG_RE.test(url)) continue;
    seen.add(url);
    if (MASTERPLAN_RE.test(tag) || MASTERPLAN_RE.test(url)) masterplan.push(url);
    else gallery.push(url);
  }

  // Fallback raw URL scan
  for (const m of unescaped.matchAll(/https?:\/\/[^"'\s<>\\]+?\.(?:webp|jpg|jpeg|png)/gi)) {
    const url = m[0];
    if (seen.has(url) || BAD_IMG_RE.test(url)) continue;
    if (!/storage\/compounds|wp-content\/uploads|s3\.eu-central-1/i.test(url)) continue;
    seen.add(url);
    if (MASTERPLAN_RE.test(url)) masterplan.push(url);
    else gallery.push(url);
  }
  return { gallery, masterplan };
}

async function fetchWpImages(baseUrl, query, project) {
  try {
    const url = `${baseUrl}/wp-json/wp/v2/posts?search=${encodeURIComponent(query)}&per_page=3`;
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { gallery: [], masterplan: [] };
    const posts = await r.json();
    if (!Array.isArray(posts)) return { gallery: [], masterplan: [] };

    const hit = posts.find((p) => titleMatchesProject(p.title?.rendered || '', project));
    if (!hit) return { gallery: [], masterplan: [] };

    const extracted = extractImagesFromHtml(hit.content?.rendered || '');
    // Also check Yoast og_image if present
    const og = hit.yoast_head_json?.og_image?.[0]?.url;
    if (og && !BAD_IMG_RE.test(og) && !extracted.gallery.includes(og)) {
      extracted.gallery.unshift(og);
    }
    return extracted;
  } catch {
    return { gallery: [], masterplan: [] };
  }
}

async function fetchCompoundGateImages(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return { gallery: [], masterplan: [] };
    const html = await r.text();
    return extractImagesFromHtml(html);
  } catch {
    return { gallery: [], masterplan: [] };
  }
}

async function downloadImage(url, slug, category, sourceType) {
  if (!url || !/^https?:\/\//.test(url)) return null;
  if (url.includes('prod-images.nawy.com')) return null;

  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 10);
  const extMatch = url.split('?')[0].match(/\.(webp|jpg|jpeg|png)$/i);
  const ext = (extMatch ? extMatch[1].toLowerCase() : 'jpg').replace('jpeg', 'jpg');
  const relFile = `projects/${slug}/${category}/${hash}.${ext}`;
  const absFile = path.join(MEDIA_PROJECTS_DIR, slug, category, `${hash}.${ext}`);

  if (fs.existsSync(absFile) && fs.statSync(absFile).size >= 12000) {
    return { file: relFile, source: url, width: null, height: null, sourceType };
  }

  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 12000) return null; // skip tiny icons/thumbnails
    fs.mkdirSync(path.dirname(absFile), { recursive: true });
    fs.writeFileSync(absFile, buf);
    return { file: relFile, source: url, width: null, height: null, sourceType };
  } catch {
    return null;
  }
}

class AsyncQueue {
  constructor() { this.items = []; this.waiters = []; this.closed = false; }
  push(item) { if (this.waiters.length) this.waiters.shift()(item); else this.items.push(item); }
  close() { this.closed = true; while (this.waiters.length) this.waiters.shift()(null); }
  async pop() { if (this.items.length) return this.items.shift(); if (this.closed) return null; return await new Promise((r) => this.waiters.push(r)); }
}

function countGallery(entry) {
  return Object.entries(entry || {})
    .filter(([k]) => !['brochure', 'masterplan'].includes(k))
    .reduce((s, [, list]) => s + list.length, 0);
}

async function main() {
  const t0 = Date.now();
  const projects = JSON.parse(fs.readFileSync(PROJECTS_PATH, 'utf8'));
  const manifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : {};
  const curation = fs.existsSync(CURATION_PATH) ? JSON.parse(fs.readFileSync(CURATION_PATH, 'utf8')) : { projects: {} };

  // Build map of cached Nawy compounds by normalized name & ID for instant S3 MasterPlan + brochure enrichment
  const nawyById = new Map();
  const nawyByName = new Map();
  if (fs.existsSync(CACHE_DIR)) {
    for (const f of fs.readdirSync(CACHE_DIR).filter((x) => x.endsWith('_en.json'))) {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, f), 'utf8'));
        if (c?.id) nawyById.set(String(c.id), c);
        if (c?.name) nawyByName.set(norm(c.name), c);
      } catch {}
    }
  }

  // Load CompoundGate sitemap once
  console.log('[Stage 1] Loading CompoundGate sitemap & Nawy S3 cache...');
  const cgMap = new Map();
  try {
    const sm = await (await fetch('https://compoundgate.com/sitemap_en.xml', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).text();
    for (const m of sm.matchAll(/<loc>(https:\/\/compoundgate\.com\/en\/[^/]+\/([^/<]+))<\/loc>/g)) {
      cgMap.set(norm(m[2]), m[1]);
    }
  } catch {}
  console.log(`[Stage 1] Ready: ${nawyById.size} cached Nawy compounds, ${cgMap.size} CompoundGate URLs.`);

  // Stage 3 download queue runs concurrently with Stage 2 discovery
  const dlQueue = new AsyncQueue();
  let dlOk = 0, dlFail = 0, mpAdded = 0, brochuresAdded = 0;

  const dlWorkers = Array.from({ length: DL_CONCURRENCY }, async () => {
    while (true) {
      const job = await dlQueue.pop();
      if (!job) break;
      const { projectId, slug, url, category, sourceType } = job;
      const entry = manifest[projectId] || (manifest[projectId] = {});
      const list = entry[category] || (entry[category] = []);
      if (list.some((a) => a.source === url)) continue;
      if (category === 'gallery' && countGallery(entry) >= MAX_GALLERY) continue;
      if (category === 'masterplan' && list.length >= 2) continue;

      const asset = await downloadImage(url, slug, category, sourceType);
      if (asset) {
        if (!list.some((a) => a.file === asset.file)) {
          list.push(asset);
          dlOk++;
          if (category === 'masterplan') mpAdded++;
          if (category !== 'masterplan' && !curation.projects[projectId]?.cover) {
            curation.projects[projectId] = { ...(curation.projects[projectId] || {}), cover: asset.file };
          }
        }
      } else {
        dlFail++;
      }
    }
  });

  // Identify projects needing gallery or masterplan enrichment
  const targets = projects.filter((p) => {
    const entry = manifest[p.id] || {};
    return countGallery(entry) < MIN_GALLERY || !(entry.masterplan?.length > 0);
  });
  console.log(`[Stage 2+3] Enriching ${targets.length}/${projects.length} projects (need gallery < ${MIN_GALLERY} or missing masterplan)...`);

  let cursor = 0;
  let processed = 0;
  const WP_SOURCES = [
    ['newaqar', 'https://www.newaqar.net'],
    ['aqarround', 'https://www.aqarround.com'],
    ['selecthouse', 'https://selecthouse.co'],
    ['korastsherot', 'https://korastsherot.com'],
    ['newcairocompounds', 'https://www.newcairocompounds.com'],
    ['thepropertyeg', 'https://thepropertyeg.com'],
  ];

  const sourceWorkers = Array.from({ length: SOURCE_CONCURRENCY }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const p = targets[idx];
      const entry = manifest[p.id] || (manifest[p.id] = {});
      const needMp = !(entry.masterplan?.length > 0);

      // 1) Instant S3 MasterPlan & brochure from Nawy cache
      const cid = p.source?.primary?.match(/compound\/(\d+)/)?.[1] || p.source?.secondary?.match(/compound\/(\d+)/)?.[1];
      const cached = (cid && nawyById.get(cid)) || nawyByName.get(norm(shortProjectName(p.name.en)));
      if (cached) {
        if (needMp && typeof cached.masterPlan === 'string' && cached.masterPlan.includes('s3.')) {
          dlQueue.push({ projectId: p.id, slug: p.slug, url: cached.masterPlan, category: 'masterplan', sourceType: 'nawy-s3' });
        }
        if (cached.brochureUrl && /^https?:\/\//.test(cached.brochureUrl) && !(entry.brochure?.length > 0)) {
          entry.brochure = [{ file: '', source: cached.brochureUrl, width: null, height: null, sourceType: 'nawy-s3', stored: 'external' }];
          brochuresAdded++;
        }
      }

      // 2) CompoundGate exact match
      const shortEn = shortProjectName(p.name.en);
      const shortAr = shortProjectName(p.name.ar);
      const cgUrl = cgMap.get(norm(shortEn)) || cgMap.get(norm(p.slug));
      let queuedGal = 0;
      let foundMp = !needMp || Boolean(cached?.masterPlan);

      if (cgUrl) {
        const res = await fetchCompoundGateImages(cgUrl);
        for (const u of res.masterplan.slice(0, 2)) {
          dlQueue.push({ projectId: p.id, slug: p.slug, url: u, category: 'masterplan', sourceType: 'compoundgate' });
          foundMp = true;
        }
        for (const u of res.gallery.slice(0, MAX_GALLERY)) {
          dlQueue.push({ projectId: p.id, slug: p.slug, url: u, category: 'gallery', sourceType: 'compoundgate' });
          queuedGal++;
        }
      }

      // 3) Egyptian WP Real Estate portals (NewAqar, AqarRound, SelectHouse)
      const currentTotal = countGallery(entry) + queuedGal;
      if (currentTotal < MIN_GALLERY || !foundMp) {
        for (const [srcName, baseUrl] of WP_SOURCES) {
          if (countGallery(entry) + queuedGal >= MAX_GALLERY && foundMp) break;
          // Try English short name first, then Arabic short name if different
          let res = await fetchWpImages(baseUrl, shortEn, p);
          if (!res.gallery.length && !res.masterplan.length && shortAr && shortAr !== shortEn) {
            res = await fetchWpImages(baseUrl, shortAr, p);
          }
          for (const u of res.masterplan.slice(0, 2)) {
            dlQueue.push({ projectId: p.id, slug: p.slug, url: u, category: 'masterplan', sourceType: srcName });
            foundMp = true;
          }
          for (const u of res.gallery.slice(0, Math.max(0, MAX_GALLERY - queuedGal))) {
            dlQueue.push({ projectId: p.id, slug: p.slug, url: u, category: 'gallery', sourceType: srcName });
            queuedGal++;
          }
        }
      }

      processed++;
      if (processed % 30 === 0 || processed === targets.length) {
        console.log(`[Stage 2+3] Scanned ${processed}/${targets.length} projects (downloaded: ${dlOk}, masterplans+: ${mpAdded}, brochures+: ${brochuresAdded})...`);
      }
    }
  });

  await Promise.all(sourceWorkers);
  dlQueue.close();
  console.log('[Stage 3] Draining remaining concurrent image downloads...');
  await Promise.all(dlWorkers);

  // Save updated manifest & curation
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(CURATION_PATH, JSON.stringify(curation, null, 2) + '\n');

  // Final coverage audit
  let zeroImg = 0, oneImg = 0, multiImg = 0, hasMp = 0, totalImgs = 0;
  for (const p of projects) {
    const e = manifest[p.id] || {};
    const c = countGallery(e);
    totalImgs += c;
    if (c === 0) zeroImg++;
    else if (c === 1) oneImg++;
    else multiImg++;
    if (e.masterplan?.length) hasMp++;
  }

  const report = {
    ranAt: new Date().toISOString(),
    elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    llmTokensUsed: 0,
    totalProjects: projects.length,
    newImagesDownloaded: dlOk,
    failedDownloads: dlFail,
    newMasterplansDownloaded: mpAdded,
    brochuresLinked: brochuresAdded,
    coverage: { zeroImg, oneImg, multiImg, hasMasterplan: hasMp, totalGalleryImages: totalImgs },
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n');
  console.log('[Done] Media enrichment complete:', JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
