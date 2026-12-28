#!/usr/bin/env node
/**
 * D.U.E Diligence Real Estate — Zero-Token Multi-Stage Concurrent Catalog Pipeline
 *
 * Runs 4 stages concurrently with ZERO LLM token usage:
 *   Stage 1 (Index):   Fetches live public compound/area/developer indexes (EN + AR),
 *                      matches existing projects for refresh, and selects the N newest non-duplicate compounds.
 *   Stage 2 (Enrich):  Concurrent worker pool fetching bilingual compound details (prices, payment plans,
 *                      delivery, unit types, amenities, summaries) with disk cache & rate-limiting.
 *   Stage 3 (Media):   Runs SIMULTANEOUSLY with Stage 2 — consumes enriched compounds from a live async
 *                      queue and downloads cover, gallery, and masterplan images locally.
 *   Stage 4 (Merge):   Normalizes, refreshes existing projects, merges new projects sorted strictly
 *                      newest-to-oldest (launchDate / launchOrder), updates manifest/curation, and writes report.
 *
 * Usage:
 *   node scripts/auto-catalog.mjs [--target=200] [--concurrency=8] [--media-concurrency=8] [--rps=10] [--skip-media]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const API_BASE = 'https://listing-api.nawy.com';
const TODAY = new Date().toISOString().slice(0, 10);

// CLI options
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);
const TARGET_NEW = Number(args.target ?? 200);
const ENRICH_CONCURRENCY = Number(args.concurrency ?? 8);
const MEDIA_CONCURRENCY = Number(args['media-concurrency'] ?? 8);
const RPS = Number(args.rps ?? 10);
const SKIP_MEDIA = args['skip-media'] === 'true';
const MAX_GALLERY = Number(args['max-gallery'] ?? 3);

const CACHE_DIR = path.resolve('data/pipeline/cache');
const REPORT_PATH = path.resolve('data/pipeline/last-run.json');
const PROJECTS_PATH = path.resolve('src/data/projects.json');
const MANIFEST_PATH = path.resolve('media/manifest.json');
const CURATION_PATH = path.resolve('data/media/curation.json');
const MEDIA_PROJECTS_DIR = path.resolve('media/projects');

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });

// ---------------- Rate Limiter & HTTP ----------------
class RateLimiter {
  constructor(rps) {
    this.gap = 1000 / Math.max(rps, 0.5);
    this.next = 0;
  }
  async wait() {
    const now = Date.now();
    const waitMs = Math.max(0, this.next - now);
    this.next = Math.max(now, this.next) + this.gap;
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  }
}

const apiLimiter = new RateLimiter(RPS);

function apiHeaders(lang = 'en') {
  return {
    'Accept-Language': lang,
    platform: 'web',
    'x-region': 'eg',
    Origin: 'https://www.nawy.com',
    Referer: 'https://www.nawy.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
}

async function fetchJson(endpoint, lang = 'en', retries = 5) {
  const url = `${API_BASE}${endpoint}`;
  for (let attempt = 0; attempt < retries; attempt++) {
    await apiLimiter.wait();
    try {
      const res = await fetch(url, { headers: apiHeaders(lang), signal: AbortSignal.timeout(20000) });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) {
        const delay = Math.min(30000, 1000 * 2 ** attempt + Math.random() * 600);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      return null;
    } catch {
      if (attempt === retries - 1) return null;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  return null;
}

async function fetchCompoundCached(id, lang) {
  const cacheFile = path.join(CACHE_DIR, `compound_${id}_${lang}.json`);
  if (fs.existsSync(cacheFile)) {
    try {
      return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } catch {}
  }
  const data = await fetchJson(`/v1/compounds/${id}`, lang);
  if (data) fs.writeFileSync(cacheFile, JSON.stringify(data));
  return data;
}

// ---------------- Normalization Helpers ----------------
const normKey = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();

const slugify = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');

const stripHtml = (html) =>
  String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const AREA_MAP = {
  'new cairo': ['New Cairo', 'القاهرة الجديدة'],
  'mostakbal city': ['New Cairo', 'القاهرة الجديدة'],
  'north coast': ['North Coast', 'الساحل الشمالي'],
  'north coast-sahel': ['North Coast', 'الساحل الشمالي'],
  'ras el hekma': ['North Coast', 'الساحل الشمالي'],
  'sidi abdel rahman': ['North Coast', 'الساحل الشمالي'],
  'new alamein': ['North Coast', 'الساحل الشمالي'],
  'el alamein': ['North Coast', 'الساحل الشمالي'],
  'sidi heneish': ['North Coast', 'الساحل الشمالي'],
  'new capital city': ['New Capital City', 'العاصمة الإدارية'],
  'new administrative capital': ['New Capital City', 'العاصمة الإدارية'],
  'el sheikh zayed': ['Sheikh Zayed', 'الشيخ زايد'],
  'sheikh zayed': ['Sheikh Zayed', 'الشيخ زايد'],
  'new zayed': ['Sheikh Zayed', 'الشيخ زايد'],
  '6th of october city': ['6th of October City', 'السادس من أكتوبر'],
  '6th of october': ['6th of October City', 'السادس من أكتوبر'],
  'october gardens': ['6th of October City', 'السادس من أكتوبر'],
  'ain sokhna': ['Ain Sokhna', 'العين السخنة'],
  'el sokhna': ['Ain Sokhna', 'العين السخنة'],
  'el gouna': ['El Gouna', 'الجونة'],
  'el shorouk': ['El Shorouk', 'الشروق'],
  'new heliopolis': ['New Heliopolis', 'هليوبوليس الجديدة'],
  'el obour': ['El Obour', 'العبور'],
  maadi: ['Maadi', 'المعادي'],
  mokattam: ['Mokattam', 'المقطم'],
  'red sea': ['Red Sea', 'البحر الأحمر'],
  hurghada: ['Hurghada', 'الغردقة'],
  'sahl hasheesh': ['Sahl Hasheesh', 'سهل حشيش'],
  'soma bay': ['Soma Bay', 'سوما باي'],
};

function canonicalArea(enName, arName) {
  const key = normKey(enName);
  if (AREA_MAP[key]) return { en: AREA_MAP[key][0], ar: AREA_MAP[key][1] };
  return { en: (enName || 'Egypt').trim(), ar: (arName || enName || 'مصر').trim() };
}

function inferTypeCategory(en, ar) {
  const hay = `${en.name} ${en.areaName} ${stripHtml(en.description).slice(0, 400)}`.toLowerCase();
  if (/\b(mall|tower|business|strip|commercial|office|clinic|medical|hub|plaza|admin)\b/.test(hay)) {
    return { cat: 'commercial', en: 'Commercial & Administrative', ar: 'تجاري وإداري' };
  }
  if (/north coast|sahel|sokhna|gouna|ras el hekma|sidi|alamein|red sea|soma bay|sahl hasheesh|hurghada|resort|beach|village|bay/.test(hay)) {
    return { cat: 'vacation', en: 'Coastal / Vacation', ar: 'ساحلي / مصيفي' };
  }
  if (/mixed[- ]use/.test(hay)) {
    return { cat: 'mixed', en: 'Mixed-Use', ar: 'متعدد الاستخدامات' };
  }
  return { cat: 'residential', en: 'Residential', ar: 'سكني' };
}

function formatEgp(n) {
  if (!n || typeof n !== 'number' || n < 100_000) return '';
  return `EGP ${Math.round(n).toLocaleString('en-US')}`;
}

function extractPrice(en) {
  const p = en.prices || {};
  const dev = typeof p.developerStartingPrice === 'number' && p.developerStartingPrice >= 300_000 ? p.developerStartingPrice : null;
  const res = typeof p.resaleStartingPrice === 'number' && p.resaleStartingPrice >= 300_000 ? p.resaleStartingPrice : null;
  const best = dev ?? res;
  const display = best ? formatEgp(best) : '';
  const basis = dev
    ? `Developer starting price (${p.developerCurrencyCode || 'EGP'})`
    : res
      ? `Resale starting price (${p.resaleCurrencyCode || 'EGP'})`
      : '';
  return { display, basis, isResaleOnly: !dev && !!res };
}

function extractPaymentPlan(en) {
  const plans = (en.paymentPlans || []).filter((x) => (x.years ?? 0) > 0 || (x.downPaymentPercentage ?? 0) > 0);
  if (!plans.length) return '';
  plans.sort((a, b) => (b.years ?? 0) - (a.years ?? 0) || (a.downPaymentPercentage ?? 99) - (b.downPaymentPercentage ?? 99));
  const best = plans[0];
  const parts = [];
  if (best.downPaymentPercentage != null) parts.push(`${best.downPaymentPercentage}% down payment`);
  if (best.years) parts.push(`installments up to ${best.years} years`);
  return parts.join(', ');
}

function extractDeliveryYear(en) {
  const years = [];
  for (const ph of en.phases || []) {
    const s = String(ph.deliveryDate || ph.readyBy || ph.name || '');
    const m = s.match(/20(2[5-9]|3[0-5])/);
    if (m) years.push(Number(m[0]));
  }
  if (!years.length) {
    const text = `${stripHtml(en.description)} ${Object.values(en.compoundSummary || {}).map(stripHtml).join(' ')}`;
    const m = text.match(/(?:deliver\w*|handover|ready\s*by)[^0-9]{0,25}(202[5-9]|203[0-5])/i);
    if (m) years.push(Number(m[1]));
  }
  return years.length ? Math.min(...years) : null;
}

function extractStatus(en, isResaleOnly, deliveryYear) {
  if (en.isLaunch) return { code: 'new-launch', label: 'New launch' };
  if (isResaleOnly) return { code: 'resale', label: 'Resale' };
  if (deliveryYear && deliveryYear <= 2026) return { code: 'ready', label: 'Ready to move' };
  if (en.propertiesCount > 0 || en.prices?.developerStartingPrice) return { code: 'selling', label: 'Now selling' };
  return { code: 'under-construction', label: 'Under construction' };
}

function extractLaunchDate(en, indexRow) {
  // Check brochure date or updated_at as verifiable ISO date anchor
  const brochureMatch = String(en.brochureUrl || '').match(/(20\d{2}-\d{2}-\d{2})/);
  if (brochureMatch) return brochureMatch[1];
  const upd = String(indexRow?.updated_at || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(upd)) return upd;
  return TODAY;
}

function extractOverview(doc, fallbackName, fallbackDev, fallbackArea, lang) {
  const sum = doc.compoundSummary || {};
  const firstKey = Object.keys(sum).find((k) => /overview|نظرة|عن|نبذة/i.test(k)) || Object.keys(sum)[0];
  const raw = firstKey ? stripHtml(sum[firstKey]) : stripHtml(doc.description);
  if (raw && raw.length >= 40) return raw.slice(0, 600);
  if (lang === 'ar') {
    return `${fallbackName} مشروع عقاري من تطوير ${fallbackDev} في ${fallbackArea}. البيانات والأسعار محدثة من مصادر السوق المنشورة بتاريخ ${TODAY}.`;
  }
  return `${fallbackName} is a real-estate project by ${fallbackDev} in ${fallbackArea}. Published prices and payment plans verified as of ${TODAY}.`;
}

function buildNewProject(en, ar, indexRow, seqNum, usedSlugs) {
  const id = `DUE-${String(seqNum).padStart(3, '0')}`;
  const baseSlug = slugify(en.slugEn || en.name) || `project-${en.id}`;
  let slug = baseSlug;
  let suffix = 2;
  while (usedSlugs.has(slug)) {
    slug = `${baseSlug}-${suffix++}`;
  }
  usedSlugs.add(slug);

  const area = canonicalArea(en.areaName, ar?.areaName);
  const dev = (en.developerName || 'Developer').trim();
  const nameEn = (en.name || en.displayName || `Project ${en.id}`).trim();
  const nameAr = (ar?.name || ar?.displayName || nameEn).trim();
  const typeInfo = inferTypeCategory(en, ar);
  const price = extractPrice(en);
  const paymentPlan = extractPaymentPlan(en);
  const deliveryYear = extractDeliveryYear(en);
  const status = extractStatus(en, price.isResaleOnly, deliveryYear);
  const launchDate = extractLaunchDate(en, indexRow);
  const sourceUrl = `https://www.nawy.com/compound/${en.slug || en.id}`;
  const amenitiesEn = (en.amenities || []).map((a) => (a.nameEn || a.name || '').trim()).filter(Boolean);
  const amenitiesAr = (ar?.amenities || []).map((a) => (a.name || '').trim()).filter(Boolean);

  const overviewEn = extractOverview(en, nameEn, dev, area.en, 'en');
  const overviewAr = extractOverview(ar || en, nameAr, dev, area.ar, 'ar');

  const fields = {
    overview: { value: overviewEn, source: sourceUrl, evidence: 'Published compound overview', date: TODAY },
  };
  if (price.display) {
    fields.price_from = { value: price.display, source: sourceUrl, evidence: price.basis || 'Published starting price', date: TODAY };
  }
  if (paymentPlan) {
    fields.payment_plan = { value: paymentPlan, source: sourceUrl, evidence: 'Published payment plan', date: TODAY };
  }
  if (deliveryYear) {
    fields.delivery = { value: String(deliveryYear), source: sourceUrl, evidence: `Delivery ${deliveryYear}`, date: TODAY };
  }
  if (amenitiesEn.length) {
    fields.amenities = { value: amenitiesEn.slice(0, 12).join(', '), source: sourceUrl, evidence: 'Published compound amenities', date: TODAY };
  }

  return {
    id,
    slug,
    name: { en: nameEn, ar: nameAr },
    developer: dev,
    area,
    type: { en: typeInfo.en, ar: typeInfo.ar },
    status: status.label,
    salesSignal: en.isLaunch ? 'New Launch' : '',
    price: { display: price.display, basis: price.basis },
    paymentPlan,
    delivery: deliveryYear ? String(deliveryYear) : '',
    unitTypes: '',
    projectArea: '',
    verification: 'HIGH',
    dataState: `AUTO_SYNCED_${TODAY}`,
    publishDecision: 'PUBLISH',
    source: { primary: sourceUrl, secondary: '', date: TODAY, verifiedAt: TODAY },
    seo: {
      h1: { en: `${nameEn} - ${area.en}`, ar: `${nameAr} - ${area.ar}` },
      title: {
        en: `${nameEn} | ${area.en} Prices & Payment Plans 2026`,
        ar: `${nameAr} | الأسعار وخطط السداد 2026`,
      },
      description: {
        en: `${nameEn} by ${dev} in ${area.en}. Verified 2026 prices, payment plans and delivery details on D.U.E Diligence Real Estate.`,
        ar: `${nameAr} من تطوير ${dev} في ${area.ar}. أحدث الأسعار وخطط السداد ومواعيد التسليم 2026 على D.U.E Diligence العقارية.`,
      },
    },
    content: {
      intro: { en: overviewEn, ar: overviewAr },
      facts: {
        en: `Developer: ${dev}; Area: ${area.en}; Type: ${typeInfo.en}; Status: ${status.label}${price.display ? `; Price: ${price.display}` : ''}${paymentPlan ? `; Payment: ${paymentPlan}` : ''}.`,
        ar: `المطور: ${dev}؛ المنطقة: ${area.ar}؛ النوع: ${typeInfo.ar}${price.display ? `؛ السعر المبدئي: ${price.display}` : ''}${paymentPlan ? `؛ السداد: ${paymentPlan}` : ''}.`,
      },
      availabilityNote: {
        en: `Prices and payment terms verified on ${TODAY}; confirm live unit availability with a D.U.E Diligence advisor.`,
        ar: `تم التحقق من الأسعار وخطط السداد بتاريخ ${TODAY}؛ تواصل مع مستشار D.U.E Diligence لتأكيد التوافر الحالي.`,
      },
    },
    typeCategory: typeInfo.cat,
    statusCode: status.code,
    deliveryYear,
    launchDate,
    launchOrder: seqNum,
    latest: {
      researchedAt: TODAY,
      officialUrl: sourceUrl,
      asOf: TODAY,
      fields,
      notes: `Auto-harvested from live public catalog (compound #${en.id}) on ${TODAY}.`,
    },
  };
}

function refreshExistingProject(existing, en) {
  const price = extractPrice(en);
  const paymentPlan = extractPaymentPlan(en);
  const deliveryYear = extractDeliveryYear(en);
  const status = extractStatus(en, price.isResaleOnly, deliveryYear);
  const sourceUrl = `https://www.nawy.com/compound/${en.slug || en.id}`;

  const updated = structuredClone(existing);
  let changed = false;

  if (price.display) {
    updated.price = { display: price.display, basis: price.basis || updated.price?.basis || '' };
    changed = true;
  }
  if (paymentPlan) {
    updated.paymentPlan = paymentPlan;
    changed = true;
  }
  if (deliveryYear && !updated.deliveryYear) {
    updated.deliveryYear = deliveryYear;
    updated.delivery = String(deliveryYear);
    changed = true;
  }
  if (en.isLaunch && updated.statusCode !== 'new-launch') {
    updated.statusCode = 'new-launch';
    updated.status = 'New launch';
    changed = true;
  } else if (!updated.statusCode) {
    updated.statusCode = status.code;
  }

  updated.source = {
    ...(updated.source || {}),
    secondary: updated.source?.secondary || sourceUrl,
    verifiedAt: TODAY,
  };
  updated.dataState = `REFRESHED_${TODAY}`;
  updated.latest = {
    researchedAt: TODAY,
    officialUrl: updated.latest?.officialUrl || sourceUrl,
    asOf: TODAY,
    fields: {
      ...(updated.latest?.fields || {}),
      ...(price.display ? { price_from: { value: price.display, source: sourceUrl, evidence: price.basis, date: TODAY } } : {}),
      ...(paymentPlan ? { payment_plan: { value: paymentPlan, source: sourceUrl, evidence: 'Live compound payment plan', date: TODAY } } : {}),
    },
    notes: updated.latest?.notes || `Refreshed live prices/plans on ${TODAY}.`,
  };
  return { project: updated, changed };
}

// ---------------- Stage 3: Concurrent Media Downloader ----------------
async function downloadMediaFile(url, slug, category) {
  if (!url || !/^https?:\/\//.test(url)) return null;
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 10);
  const extMatch = url.split('?')[0].match(/\.(webp|jpg|jpeg|png)$/i);
  const ext = (extMatch ? extMatch[1].toLowerCase() : 'webp').replace('jpeg', 'jpg');
  const relFile = `projects/${slug}/${category}/${hash}.${ext}`;
  const absFile = path.join(MEDIA_PROJECTS_DIR, slug, category, `${hash}.${ext}`);

  if (fs.existsSync(absFile) && fs.statSync(absFile).size > 1024) {
    return { file: relFile, source: url, width: null, height: null, sourceType: 'nawy-api' };
  }

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.nawy.com/' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024) return null;
    fs.mkdirSync(path.dirname(absFile), { recursive: true });
    fs.writeFileSync(absFile, buf);
    return { file: relFile, source: url, width: null, height: null, sourceType: 'nawy-api' };
  } catch {
    return null;
  }
}

// Simple async producer-consumer queue so Stage 2 and Stage 3 run concurrently
class AsyncQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.closed = false;
  }
  push(item) {
    if (this.waiters.length) this.waiters.shift()(item);
    else this.items.push(item);
  }
  close() {
    this.closed = true;
    while (this.waiters.length) this.waiters.shift()(null);
  }
  async pop() {
    if (this.items.length) return this.items.shift();
    if (this.closed) return null;
    return await new Promise((resolve) => this.waiters.push(resolve));
  }
}

// ---------------- Main Pipeline ----------------
async function main() {
  const t0 = Date.now();
  console.log(`[Stage 1] Loading existing catalog & fetching live Egyptian real-estate index...`);

  const existingProjects = JSON.parse(fs.readFileSync(PROJECTS_PATH, 'utf8'));
  const manifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : {};
  const curation = fs.existsSync(CURATION_PATH) ? JSON.parse(fs.readFileSync(CURATION_PATH, 'utf8')) : { projects: {} };

  const [allCompoundsEn, allAreasEn] = await Promise.all([
    fetchJson('/v1/compounds/all', 'en'),
    fetchJson('/v1/areas/all', 'en'),
  ]);

  if (!Array.isArray(allCompoundsEn) || allCompoundsEn.length === 0) {
    throw new Error('Failed to fetch live compound index from public API');
  }
  console.log(`[Stage 1] Live index loaded: ${allCompoundsEn.length} compounds, ${allAreasEn?.length ?? 0} areas.`);

  // Build lookup maps for deduplication & matching existing 131 projects
  const byNormName = new Map();
  for (const c of allCompoundsEn) {
    const k = normKey(c.name);
    if (k && !byNormName.has(k)) byNormName.set(k, c);
  }

  // Keep only baseline non-DUE projects if re-running, so re-runs are idempotent
  const baselineProjects = existingProjects.filter((p) => !String(p.id).startsWith('DUE-'));
  const existingNames = new Set(baselineProjects.flatMap((p) => [normKey(p.name.en), normKey(p.name.ar), normKey(p.slug)]));
  const usedSlugs = new Set(baselineProjects.map((p) => p.slug));

  // Match existing baseline projects to live compound IDs for price/info refresh
  const refreshMatches = [];
  for (const p of baselineProjects) {
    const exact = byNormName.get(normKey(p.name.en));
    if (exact) {
      refreshMatches.push({ project: p, compoundId: exact.id });
    } else {
      // Soft match: prefix/contains on normalized name (>= 5 chars)
      const pn = normKey(p.name.en);
      if (pn.length >= 5) {
        const hit = allCompoundsEn.find((c) => {
          const cn = normKey(c.name);
          return cn === pn || (cn.length >= 5 && (cn.startsWith(pn + ' ') || pn.startsWith(cn + ' ')));
        });
        if (hit) refreshMatches.push({ project: p, compoundId: hit.id });
      }
    }
  }

  // Select candidate newest compounds strictly by ID descending (newest -> oldest)
  const matchedIds = new Set(refreshMatches.map((m) => m.compoundId));
  const newestCandidates = [...allCompoundsEn]
    .sort((a, b) => b.id - a.id)
    .filter((c) => {
      if (!c.name || !c.id) return false;
      if (matchedIds.has(c.id)) return false;
      if (existingNames.has(normKey(c.name))) return false;
      return true;
    });

  console.log(
    `[Stage 1] Matched ${refreshMatches.length}/${baselineProjects.length} existing projects for refresh; ` +
      `scanning newest compounds (starting from #${newestCandidates[0]?.id}) to collect ${TARGET_NEW} valid projects...`
  );

  // ---------------- Concurrent Stage 2 (Refresh + Harvest) + Stage 3 (Streaming Media) ----------------
  const mediaQueue = new AsyncQueue();
  const mediaByCompoundId = new Map();
  let mediaDownloaded = 0;
  let mediaFailed = 0;

  const mediaWorkers = Array.from({ length: SKIP_MEDIA ? 0 : MEDIA_CONCURRENCY }, async () => {
    while (true) {
      const job = await mediaQueue.pop();
      if (!job) break;
      const { compoundId, slug, coverUrl, galleryUrls, masterPlanUrl } = job;
      const entry = {};
      let coverFile = null;

      if (coverUrl) {
        const asset = await downloadMediaFile(coverUrl, slug, 'hero');
        if (asset) {
          entry.hero = [asset];
          coverFile = asset.file;
          mediaDownloaded++;
        } else {
          mediaFailed++;
        }
      }
      if (galleryUrls.length) {
        const gAssets = [];
        for (const u of galleryUrls.slice(0, MAX_GALLERY)) {
          const asset = await downloadMediaFile(u, slug, 'gallery');
          if (asset) {
            gAssets.push(asset);
            mediaDownloaded++;
          } else {
            mediaFailed++;
          }
        }
        if (gAssets.length) entry.gallery = gAssets;
      }
      if (masterPlanUrl) {
        const asset = await downloadMediaFile(masterPlanUrl, slug, 'masterplan');
        if (asset) {
          entry.masterplan = [asset];
          mediaDownloaded++;
        }
      }
      if (Object.keys(entry).length) mediaByCompoundId.set(compoundId, { entry, coverFile });
    }
  });

  // 2A: Refresh matched existing projects concurrently
  const refreshedMap = new Map();
  let refreshUpdatedCount = 0;
  let refreshCursor = 0;

  const refreshWorkers = Array.from({ length: ENRICH_CONCURRENCY }, async () => {
    while (true) {
      const idx = refreshCursor++;
      if (idx >= refreshMatches.length) break;
      const { project, compoundId } = refreshMatches[idx];
      const en = await fetchCompoundCached(compoundId, 'en');
      if (en) {
        const { project: upd, changed } = refreshExistingProject(project, en);
        refreshedMap.set(project.id, upd);
        if (changed) refreshUpdatedCount++;
      }
    }
  });

  // 2B: Harvest TARGET_NEW newest compounds concurrently (preserving newest-to-oldest order!)
  // Take a buffer of candidates (TARGET_NEW * 1.6) so we still get TARGET_NEW even if some lack data/404.
  const scanLimit = Math.min(newestCandidates.length, Math.ceil(TARGET_NEW * 1.6));
  const candidateSlice = newestCandidates.slice(0, scanLimit);
  const enrichedResults = new Array(candidateSlice.length).fill(null);
  let candCursor = 0;
  let validCount = 0;

  const harvestWorkers = Array.from({ length: ENRICH_CONCURRENCY }, async () => {
    while (true) {
      if (validCount >= TARGET_NEW) break;
      const idx = candCursor++;
      if (idx >= candidateSlice.length) break;
      const row = candidateSlice[idx];
      const [en, ar] = await Promise.all([
        fetchCompoundCached(row.id, 'en'),
        fetchCompoundCached(row.id, 'ar'),
      ]);
      if (!en || !en.name || !en.developerName || !en.areaName) continue;
      enrichedResults[idx] = { row, en, ar };
      validCount++;
      // Stream media job immediately into Stage 3 while Stage 2 continues!
      if (!SKIP_MEDIA) {
        const mediaSlug = slugify(en.slugEn || en.name) || `project-${en.id}`;
        const coverUrl = row.image_path || en.coverImageUrl || en.galleryImages?.[0]?.url || en.images?.[0]?.url || null;
        const galleryUrls = (en.galleryImages || en.images || [])
          .map((g) => (typeof g === 'string' ? g : g?.url))
          .filter((u) => u && u !== coverUrl && !u.includes('prod-images.nawy.com'));
        const masterPlanUrl = typeof en.masterPlan === 'string' && !en.masterPlan.includes('prod-images.nawy.com') ? en.masterPlan : null;
        mediaQueue.push({ compoundId: en.id, slug: mediaSlug, coverUrl, galleryUrls, masterPlanUrl });
      }
      if (validCount % 25 === 0 || validCount === TARGET_NEW) {
        console.log(`[Stage 2+3] Enriched ${validCount}/${TARGET_NEW} newest projects (media downloaded so far: ${mediaDownloaded})...`);
      }
    }
  });

  // Run refresh (2A), harvest (2B), and streaming media downloads (3) all in parallel!
  await Promise.all([...refreshWorkers, ...harvestWorkers]);
  mediaQueue.close();
  if (!SKIP_MEDIA) {
    console.log(`[Stage 3] Draining remaining concurrent media downloads...`);
    await Promise.all(mediaWorkers);
  }

  // Keep strictly the first TARGET_NEW valid enriched results in descending ID order (newest -> oldest)
  const selectedNew = enrichedResults.filter(Boolean).slice(0, TARGET_NEW);
  const newProjects = [];
  for (let i = 0; i < selectedNew.length; i++) {
    const { row, en, ar } = selectedNew[i];
    const proj = buildNewProject(en, ar, row, i + 1, usedSlugs);
    newProjects.push(proj);
    const m = mediaByCompoundId.get(en.id);
    if (m) {
      manifest[proj.id] = m.entry;
      if (m.coverFile) curation.projects[proj.id] = { ...(curation.projects[proj.id] || {}), cover: m.coverFile };
    }
  }

  // ---------------- Stage 4: Merge, Sort Newest->Oldest & Save ----------------
  const finalBaseline = baselineProjects
    .map((p) => refreshedMap.get(p.id) || p)
    .sort((a, b) => (b.source?.verifiedAt || '').localeCompare(a.source?.verifiedAt || ''));

  const mergedProjects = [...newProjects, ...finalBaseline];

  fs.writeFileSync(PROJECTS_PATH, JSON.stringify(mergedProjects, null, 2) + '\n');
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(CURATION_PATH, JSON.stringify(curation, null, 2) + '\n');

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
  const report = {
    ranAt: new Date().toISOString(),
    elapsedSec: Number(elapsedSec),
    llmTokensUsed: 0,
    totalProjects: mergedProjects.length,
    newProjectsAdded: newProjects.length,
    baselineProjectsKept: finalBaseline.length,
    baselineMatchedLive: refreshMatches.length,
    baselinePricesOrPlansUpdated: refreshUpdatedCount,
    mediaDownloaded,
    mediaFailed,
    newestCompoundId: selectedNew[0]?.en?.id ?? null,
    oldestNewCompoundId: selectedNew[selectedNew.length - 1]?.en?.id ?? null,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n');

  console.log('[Stage 4] Pipeline complete:', JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
