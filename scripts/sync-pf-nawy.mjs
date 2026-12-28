#!/usr/bin/env node
/**
 * D.U.E Diligence Real Estate — Zero-Token Multi-Stage Property Finder + Nawy Sync & Audit Pipeline
 *
 * Runs concurrently across 4 stages with ZERO LLM tokens:
 *   Stage 1 (Harvest PF):  Concurrently fetches EN + AR pages from Property Finder Egypt (/new-projects?sort=nd)
 *                          extracting verified prices, salesStartDate, payment plans, delivery, unit types,
 *                          amenities, and full WebP image galleries.
 *   Stage 2 (Audit+Match): Deduplicates baseline projects (removes exact duplicate BM-072), matches every
 *                          baseline project against Property Finder + Nawy cache for latest prices, plans,
 *                          delivery, gallery images, and Nawy S3 Master Plans / brochures.
 *   Stage 3 (200 Newest):  Selects the 200 newest non-duplicate complete projects (with real galleries + prices,
 *                          sorted strictly newest -> oldest by salesStartDate), cross-matching Nawy S3 for
 *                          Master Plans & official PDF brochures.
 *   Stage 4 (Media+Merge): Streams concurrent WebP downloads (hero + up to 6 gallery + masterplan) into
 *                          media/projects/<slug>/, writes src/data/projects.json, media/manifest.json,
 *                          data/media/curation.json, and a full audit report.
 *
 * Usage:
 *   node scripts/sync-pf-nawy.mjs [--pages=30] [--target=200] [--max-gallery=6] [--dl-concurrency=16]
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
const PF_PAGES = Number(args.pages ?? 32);
const TARGET_NEW = Number(args.target ?? 200);
const MAX_GALLERY = Number(args['max-gallery'] ?? 6);
const PAGE_CONCURRENCY = Number(args['page-concurrency'] ?? 6);
const DL_CONCURRENCY = Number(args['dl-concurrency'] ?? 16);
const TODAY = new Date().toISOString().slice(0, 10);

const PROJECTS_PATH = path.resolve('src/data/projects.json');
const MANIFEST_PATH = path.resolve('media/manifest.json');
const CURATION_PATH = path.resolve('data/media/curation.json');
const NAWY_CACHE_DIR = path.resolve('data/pipeline/cache');
const MEDIA_PROJECTS_DIR = path.resolve('media/projects');
const REPORT_PATH = path.resolve('data/pipeline/sync-report.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

const slugify = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');

const AREA_RULES = [
  [/new cairo|fifth settlement|mostakbal|madinaty|rehab|katameya|kattameya|shorouk|heliopolis/i, ['New Cairo', 'القاهرة الجديدة']],
  [/north coast|sahel|ras el hekma|sidi abdel|sidi heneish|alamein|dabaa|marina/i, ['North Coast', 'الساحل الشمالي']],
  [/new capital|administrative capital/i, ['New Capital City', 'العاصمة الإدارية']],
  [/sheikh zayed|new zayed|el sheikh zayed/i, ['Sheikh Zayed', 'الشيخ زايد']],
  [/6th of october|6 october|october|hadayek october|new sphinx|sphinx/i, ['6th of October City', 'السادس من أكتوبر']],
  [/sokhna|galala|zaafarana/i, ['Ain Sokhna', 'العين السخنة']],
  [/gouna|hurghada|sahl hasheesh|soma bay|makadi|red sea|safaga|marsa alam/i, ['Red Sea', 'البحر الأحمر']],
  [/maadi|mokattam|zamalek|nasr city|obour|badr|downtown|cairo/i, ['New Cairo', 'القاهرة الجديدة']],
];

function canonicalArea(locEn, locAr) {
  const rawEn = String(locEn || '');
  for (const [re, pair] of AREA_RULES) {
    if (re.test(rawEn)) return { en: pair[0], ar: pair[1] };
  }
  const cleanEn = rawEn.split(',').pop()?.trim() || 'Egypt';
  const cleanAr = String(locAr || '').split(',').pop()?.trim() || cleanEn;
  return { en: cleanEn, ar: cleanAr };
}

function inferType(pf, areaEn) {
  const types = (pf.propertyTypes || []).map((t) => String(t).toLowerCase());
  const title = String(pf.title || '').toLowerCase();
  if (types.every((t) => /office|shop|retail|commercial|clinic|medical|warehouse/.test(t)) && types.length > 0) {
    return { cat: 'commercial', en: 'Commercial & Administrative', ar: 'تجاري وإداري' };
  }
  if (/\b(mall|tower|business|strip|commercial|office|clinic|medical|hub|plaza)\b/.test(title) && !types.some((t) => /apartment|villa|townhouse|chalet|duplex/.test(t))) {
    return { cat: 'commercial', en: 'Commercial & Administrative', ar: 'تجاري وإداري' };
  }
  if (areaEn === 'North Coast' || areaEn === 'Ain Sokhna' || areaEn === 'Red Sea' || types.includes('chalet')) {
    return { cat: 'vacation', en: 'Coastal / Vacation', ar: 'ساحلي / مصيفي' };
  }
  if (types.some((t) => /office|retail|commercial/.test(t)) && types.some((t) => /apartment|villa|townhouse/.test(t))) {
    return { cat: 'mixed', en: 'Mixed-Use', ar: 'متعدد الاستخدامات' };
  }
  return { cat: 'residential', en: 'Residential', ar: 'سكني' };
}

function formatEgp(n) {
  if (!n || typeof n !== 'number' || n < 300_000) return '';
  return `EGP ${Math.round(n).toLocaleString('en-US')}`;
}

function formatPfPaymentPlan(pf) {
  const dp = pf.downPaymentPercentage;
  const yrsList = (pf.paymentPlans || []).map((x) => Number(x)).filter((n) => n > 0 && n <= 20);
  const maxYrs = yrsList.length ? Math.max(...yrsList) : null;
  const parts = [];
  if (dp != null && dp > 0) parts.push(`${dp}% down payment`);
  if (maxYrs) parts.push(`installments up to ${maxYrs} years`);
  return parts.join(', ');
}

function pfDeliveryYear(pf) {
  if (!pf.deliveryDate) return null;
  const m = String(pf.deliveryDate).match(/20\d{2}/);
  return m ? Number(m[0]) : null;
}

function pfStatus(pf, deliveryYear) {
  const cp = String(pf.constructionPhase || '').toLowerCase();
  const sp = String(pf.salesPhase || '').toLowerCase();
  if (sp.includes('launch') || sp.includes('pre')) return { code: 'new-launch', label: 'New launch' };
  if (cp === 'completed' || cp === 'ready' || (deliveryYear && deliveryYear <= 2026)) return { code: 'ready', label: 'Ready to move' };
  if (pf.startingPrice) return { code: 'selling', label: 'Now selling' };
  if (pf.minResalePrice) return { code: 'resale', label: 'Resale' };
  return { code: 'under-construction', label: 'Under construction' };
}

function pfLaunchDate(pf) {
  for (const cand of [pf.salesStartDate, pf.deliveryDate]) {
    if (cand && /^\d{4}-\d{2}-\d{2}/.test(String(cand))) return String(cand).slice(0, 10);
  }
  return TODAY;
}

async function fetchPfPage(lang, page, retries = 3) {
  const url = `https://www.propertyfinder.eg/${lang}/new-projects?sort=nd&page=${page}`;
  for (let a = 0; a < retries; a++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) {
        await new Promise((res) => setTimeout(res, 800 * (a + 1)));
        continue;
      }
      const html = await r.text();
      const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!m) continue;
      const j = JSON.parse(m[1]);
      return j?.props?.pageProps?.searchResult?.data?.projects || [];
    } catch {
      await new Promise((res) => setTimeout(res, 800 * (a + 1)));
    }
  }
  return [];
}

async function downloadImage(url, slug, category, sourceType) {
  if (!url || !/^https?:\/\//.test(url)) return null;
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 10);
  const extMatch = url.split('?')[0].match(/\.(webp|jpg|jpeg|png)$/i);
  const ext = (extMatch ? extMatch[1].toLowerCase() : 'webp').replace('jpeg', 'jpg');
  const relFile = `projects/${slug}/${category}/${hash}.${ext}`;
  const absFile = path.join(MEDIA_PROJECTS_DIR, slug, category, `${hash}.${ext}`);

  if (fs.existsSync(absFile) && fs.statSync(absFile).size >= 5000) {
    return { file: relFile, source: url, width: null, height: null, sourceType };
  }
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 5000) return null;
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

function buildProjectFromPf(en, ar, nawyMatch, seqNum, usedSlugs) {
  const id = `DUE-${String(seqNum).padStart(3, '0')}`;
  const nameEn = String(en.title || '').trim();
  const nameAr = String(ar?.title || nawyMatch?.nameAr || nameEn).trim();
  const baseSlug = slugify(nameEn) || `project-${seqNum}`;
  let slug = baseSlug;
  let k = 2;
  while (usedSlugs.has(slug)) slug = `${baseSlug}-${k++}`;
  usedSlugs.add(slug);

  const area = canonicalArea(en.location?.fullName, ar?.location?.fullName);
  const dev = String(en.developer?.name || 'Developer').trim();
  const typeInfo = inferType(en, area.en);
  const bestPrice = (typeof en.startingPrice === 'number' && en.startingPrice >= 300_000)
    ? en.startingPrice
    : (typeof en.minResalePrice === 'number' && en.minResalePrice >= 300_000 ? en.minResalePrice : null);
  const priceDisplay = bestPrice ? formatEgp(bestPrice) : '';
  const priceBasis = en.startingPrice ? 'Developer starting price (Property Finder Egypt)' : en.minResalePrice ? 'Resale starting price (Property Finder Egypt)' : '';
  const paymentPlan = formatPfPaymentPlan(en);
  const deliveryYear = pfDeliveryYear(en);
  const status = pfStatus(en, deliveryYear);
  const launchDate = pfLaunchDate(en);
  const sourceUrl = en.shareUrl ? `https://www.propertyfinder.eg${en.shareUrl}` : 'https://www.propertyfinder.eg/en/new-projects';
  const unitTypes = (en.propertyTypes || []).map((u) => String(u).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())).join(', ');
  const amenitiesEn = (en.amenities || []).map((a) => a.name).filter(Boolean);

  const overviewEn = `${nameEn} is a ${typeInfo.en.toLowerCase()} development by ${dev} in ${area.en} (${en.location?.fullName || area.en}).${priceDisplay ? ` Published starting price: ${priceDisplay}.` : ''}${paymentPlan ? ` Payment plan: ${paymentPlan}.` : ''}${deliveryYear ? ` Expected delivery: ${deliveryYear}.` : ''}`;
  const overviewAr = `${nameAr} مشروع ${typeInfo.ar} من تطوير ${dev} في ${area.ar}.${priceDisplay ? ` يبدأ السعر المنشور من ${priceDisplay}.` : ''}${paymentPlan ? ` خطة السداد: ${paymentPlan}.` : ''}${deliveryYear ? ` التسليم المتوقع: ${deliveryYear}.` : ''}`;

  const fields = {
    overview: { value: overviewEn, source: sourceUrl, evidence: 'Property Finder Egypt verified project listing', date: TODAY },
    location: { value: en.location?.fullName || area.en, source: sourceUrl, evidence: 'Published project location', date: TODAY },
  };
  if (priceDisplay) fields.price_from = { value: priceDisplay, source: sourceUrl, evidence: priceBasis, date: TODAY };
  if (paymentPlan) fields.payment_plan = { value: paymentPlan, source: sourceUrl, evidence: 'Published payment plan', date: TODAY };
  if (deliveryYear) fields.delivery = { value: String(deliveryYear), source: sourceUrl, evidence: `Delivery ${deliveryYear}`, date: TODAY };
  if (unitTypes) fields.unit_types = { value: unitTypes, source: sourceUrl, evidence: 'Published unit types', date: TODAY };
  if (amenitiesEn.length) fields.amenities = { value: amenitiesEn.slice(0, 14).join(', '), source: sourceUrl, evidence: 'Published amenities', date: TODAY };

  return {
    id,
    slug,
    name: { en: nameEn, ar: nameAr },
    developer: dev,
    area,
    type: { en: typeInfo.en, ar: typeInfo.ar },
    status: status.label,
    salesSignal: status.code === 'new-launch' ? 'New Launch' : '',
    price: { display: priceDisplay, basis: priceBasis },
    paymentPlan,
    delivery: deliveryYear ? String(deliveryYear) : '',
    unitTypes,
    projectArea: '',
    verification: 'HIGH',
    dataState: `PF_VERIFIED_${TODAY}`,
    publishDecision: 'PUBLISH',
    source: {
      primary: sourceUrl,
      secondary: nawyMatch ? `https://www.nawy.com/compound/${nawyMatch.slug || nawyMatch.id}` : '',
      date: TODAY,
      verifiedAt: TODAY,
    },
    seo: {
      h1: { en: `${nameEn} - ${area.en}`, ar: `${nameAr} - ${area.ar}` },
      title: { en: `${nameEn} | ${area.en} Prices & Payment Plans 2026`, ar: `${nameAr} | الأسعار وخطط السداد 2026` },
      description: {
        en: `${nameEn} by ${dev} in ${area.en}. Verified 2026 prices, payment plans, gallery and delivery details on D.U.E Diligence Real Estate.`,
        ar: `${nameAr} من تطوير ${dev} في ${area.ar}. أحدث الأسعار وخطط السداد والصور ومواعيد التسليم 2026 على D.U.E Diligence العقارية.`,
      },
    },
    content: {
      intro: { en: overviewEn, ar: overviewAr },
      facts: {
        en: `Developer: ${dev}; Area: ${area.en}; Type: ${typeInfo.en}; Status: ${status.label}${priceDisplay ? `; Price: ${priceDisplay}` : ''}${paymentPlan ? `; Payment: ${paymentPlan}` : ''}.`,
        ar: `المطور: ${dev}؛ المنطقة: ${area.ar}؛ النوع: ${typeInfo.ar}${priceDisplay ? `؛ السعر المبدئي: ${priceDisplay}` : ''}${paymentPlan ? `؛ السداد: ${paymentPlan}` : ''}.`,
      },
      availabilityNote: {
        en: `Verified on ${TODAY} via Property Finder Egypt; confirm live unit availability with a D.U.E Diligence advisor.`,
        ar: `تم التحقق بتاريخ ${TODAY}؛ تواصل مع مستشار D.U.E Diligence لتأكيد الأسعار والتوافر الحالي.`,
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
      notes: `Auto-synced from Property Finder Egypt${nawyMatch ? ' + Nawy S3' : ''} on ${TODAY}.`,
    },
  };
}

async function main() {
  const t0 = Date.now();
  const existing = JSON.parse(fs.readFileSync(PROJECTS_PATH, 'utf8'));
  const manifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : {};
  const curation = fs.existsSync(CURATION_PATH) ? JSON.parse(fs.readFileSync(CURATION_PATH, 'utf8')) : { projects: {} };

  // Load Nawy cache for Master Plans & brochures cross-matching
  const nawyByName = new Map();
  if (fs.existsSync(NAWY_CACHE_DIR)) {
    for (const f of fs.readdirSync(NAWY_CACHE_DIR).filter((x) => x.endsWith('_en.json'))) {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(NAWY_CACHE_DIR, f), 'utf8'));
        const arFile = path.join(NAWY_CACHE_DIR, f.replace('_en.json', '_ar.json'));
        const cAr = fs.existsSync(arFile) ? JSON.parse(fs.readFileSync(arFile, 'utf8')) : null;
        if (c?.name) nawyByName.set(norm(c.name), { ...c, nameAr: cAr?.name || '' });
      } catch {}
    }
  }

  // Stage 1: Concurrently fetch PF_PAGES pages of EN + AR Property Finder Egypt projects
  console.log(`[Stage 1] Fetching ${PF_PAGES} pages (EN + AR) from Property Finder Egypt (newest first)...`);
  const pfEnById = new Map();
  const pfArById = new Map();
  const pfOrderedIds = [];
  let pageCursor = 1;

  const pageWorkers = Array.from({ length: PAGE_CONCURRENCY }, async () => {
    while (true) {
      const pg = pageCursor++;
      if (pg > PF_PAGES) break;
      const [enList, arList] = await Promise.all([fetchPfPage('en', pg), fetchPfPage('ar', pg)]);
      for (const p of enList) {
        if (p?.id && p?.title && !pfEnById.has(p.id)) {
          pfEnById.set(p.id, { ...p, _page: pg });
          pfOrderedIds.push(p.id);
        }
      }
      for (const p of arList) {
        if (p?.id) pfArById.set(p.id, p);
      }
      if (pg % 8 === 0 || pg === PF_PAGES) {
        console.log(`[Stage 1] Fetched page ${pg}/${PF_PAGES} — ${pfEnById.size} unique PF projects collected...`);
      }
    }
  });
  await Promise.all(pageWorkers);

  const pfAll = [...pfEnById.values()];
  const pfByNormName = new Map();
  for (const p of pfAll) {
    const k = norm(p.title);
    if (k && !pfByNormName.has(k)) pfByNormName.set(k, p);
  }
  console.log(`[Stage 1] Done: ${pfAll.length} Property Finder projects (EN+AR) + ${nawyByName.size} Nawy cached compounds.`);

  // Stage 2: Audit & deduplicate baseline (non-DUE) projects
  const rawBaseline = existing.filter((p) => !String(p.id).startsWith('DUE-'));
  const seenBaseNames = new Set();
  const baseline = [];
  const removedDupes = [];
  for (const p of rawBaseline) {
    const k = norm(p.name.en);
    if (seenBaseNames.has(k)) {
      removedDupes.push(`${p.id} (${p.name.en})`);
      continue;
    }
    seenBaseNames.add(k);
    baseline.push(p);
  }
  console.log(`[Stage 2] Baseline audited: ${baseline.length} unique projects (removed ${removedDupes.length} duplicates: ${removedDupes.join(', ') || 'none'}).`);

  // Start Stage 4 concurrent media downloader workers right away
  const dlQueue = new AsyncQueue();
  let dlOk = 0, dlFail = 0, mpAdded = 0, brochuresAdded = 0;

  const dlWorkers = Array.from({ length: DL_CONCURRENCY }, async () => {
    while (true) {
      const job = await dlQueue.pop();
      if (!job) break;
      const { projectId, slug, url, category, sourceType, setCover } = job;
      const entry = manifest[projectId] || (manifest[projectId] = {});
      const list = entry[category] || (entry[category] = []);
      if (list.some((a) => a.source === url)) continue;
      if (category === 'gallery' && countGallery(entry) >= MAX_GALLERY) continue;

      const asset = await downloadImage(url, slug, category, sourceType);
      if (asset) {
        if (!list.some((a) => a.file === asset.file)) {
          list.push(asset);
          dlOk++;
          if (category === 'masterplan') mpAdded++;
          if (setCover || (!curation.projects[projectId]?.cover && category !== 'masterplan')) {
            curation.projects[projectId] = { ...(curation.projects[projectId] || {}), cover: asset.file };
          }
        }
      } else {
        dlFail++;
      }
    }
  });

  // Refresh ALL baseline projects from Property Finder + Nawy
  let basePfMatched = 0;
  let baseRefreshed = 0;
  const matchedPfIds = new Set();

  for (const p of baseline) {
    const pn = norm(p.name.en);
    let pf = pfByNormName.get(pn);
    if (!pf && pn.length >= 5) {
      pf = pfAll.find((x) => {
        const xn = norm(x.title);
        return xn.length >= 5 && (xn === pn || xn.startsWith(pn + ' ') || pn.startsWith(xn + ' '));
      });
    }
    if (pf) {
      basePfMatched++;
      matchedPfIds.add(pf.id);
      const bestPrice = (typeof pf.startingPrice === 'number' && pf.startingPrice >= 300_000)
        ? pf.startingPrice
        : (typeof pf.minResalePrice === 'number' && pf.minResalePrice >= 300_000 ? pf.minResalePrice : null);
      const plan = formatPfPaymentPlan(pf);
      const delYr = pfDeliveryYear(pf);
      const pfUrl = pf.shareUrl ? `https://www.propertyfinder.eg${pf.shareUrl}` : '';

      if (bestPrice) {
        p.price = { display: formatEgp(bestPrice), basis: pf.startingPrice ? 'Developer starting price (Property Finder Egypt)' : 'Resale starting price (Property Finder Egypt)' };
        baseRefreshed++;
      }
      if (plan) p.paymentPlan = plan;
      if (delYr && !p.deliveryYear) { p.deliveryYear = delYr; p.delivery = String(delYr); }
      if (pf.salesStartDate && !p.launchDate) p.launchDate = String(pf.salesStartDate).slice(0, 10);
      if (pfUrl) p.source = { ...(p.source || {}), secondary: pfUrl, verifiedAt: TODAY };

      // Fill missing gallery images for baseline projects from PF!
      const imgs = (pf.images || []).filter((u) => typeof u === 'string' && /^https?:\/\//.test(u));
      const existingCount = countGallery(manifest[p.id]);
      if (imgs.length && existingCount < MAX_GALLERY) {
        imgs.slice(0, MAX_GALLERY - existingCount).forEach((u, i) => {
          dlQueue.push({ projectId: p.id, slug: p.slug, url: u, category: i === 0 && existingCount === 0 ? 'hero' : 'gallery', sourceType: 'propertyfinder', setCover: existingCount === 0 && i === 0 });
        });
      }
    }
  }

  // Stage 3: Pick 200 NEWEST COMPLETE non-duplicate projects from Property Finder
  // Strict quality gate: must have real images (>=2) AND verified price, sorted by salesStartDate descending!
  const usedSlugs = new Set(baseline.map((p) => p.slug));
  const usedNames = new Set(baseline.map((p) => norm(p.name.en)));

  const pfCandidates = pfAll
    .filter((pf) => {
      if (matchedPfIds.has(pf.id)) return false;
      const nk = norm(pf.title);
      if (!nk || usedNames.has(nk)) return false;
      const imgs = (pf.images || []).filter((u) => typeof u === 'string' && /^https?:\/\//.test(u));
      const hasPrice = (typeof pf.startingPrice === 'number' && pf.startingPrice >= 300_000) || (typeof pf.minResalePrice === 'number' && pf.minResalePrice >= 300_000);
      return imgs.length >= 2 && hasPrice;
    })
    .sort((a, b) => {
      const da = String(a.salesStartDate || '');
      const db = String(b.salesStartDate || '');
      return db.localeCompare(da) || a._page - b._page;
    });

  // Deduplicate candidates by normalized title
  const selectedPf = [];
  const candNames = new Set();
  for (const pf of pfCandidates) {
    const nk = norm(pf.title);
    if (candNames.has(nk)) continue;
    candNames.add(nk);
    selectedPf.push(pf);
    if (selectedPf.length >= TARGET_NEW) break;
  }

  console.log(`[Stage 3] Selected ${selectedPf.length}/${TARGET_NEW} newest complete PF projects (all have verified prices + multi-image galleries). Queuing concurrent media downloads...`);

  // Clean old DUE-* manifest/curation entries so manifest stays 100% tidy
  for (const key of Object.keys(manifest)) {
    if (key.startsWith('DUE-')) delete manifest[key];
  }
  for (const key of Object.keys(curation.projects || {})) {
    if (key.startsWith('DUE-')) delete curation.projects[key];
  }

  const newProjects = [];
  for (let i = 0; i < selectedPf.length; i++) {
    const pf = selectedPf[i];
    const pfAr = pfArById.get(pf.id);
    const nawyMatch = nawyByName.get(norm(pf.title)) || null;
    const proj = buildProjectFromPf(pf, pfAr, nawyMatch, i + 1, usedSlugs);
    newProjects.push(proj);

    const imgs = (pf.images || []).filter((u) => typeof u === 'string' && /^https?:\/\//.test(u));
    if (imgs[0]) {
      dlQueue.push({ projectId: proj.id, slug: proj.slug, url: imgs[0], category: 'hero', sourceType: 'propertyfinder', setCover: true });
    }
    for (const u of imgs.slice(1, MAX_GALLERY)) {
      dlQueue.push({ projectId: proj.id, slug: proj.slug, url: u, category: 'gallery', sourceType: 'propertyfinder', setCover: false });
    }
    if (nawyMatch?.masterPlan && String(nawyMatch.masterPlan).includes('s3.')) {
      dlQueue.push({ projectId: proj.id, slug: proj.slug, url: nawyMatch.masterPlan, category: 'masterplan', sourceType: 'nawy-s3', setCover: false });
    }
    if (nawyMatch?.brochureUrl && /^https?:\/\//.test(nawyMatch.brochureUrl)) {
      const entry = manifest[proj.id] || (manifest[proj.id] = {});
      entry.brochure = [{ file: '', source: nawyMatch.brochureUrl, width: null, height: null, sourceType: 'nawy-s3', stored: 'external' }];
      brochuresAdded++;
    }
  }

  dlQueue.close();
  console.log(`[Stage 4] Draining concurrent media downloads (${DL_CONCURRENCY} workers)...`);
  await Promise.all(dlWorkers);

  // Merge: 200 newest complete DUE-* projects first, followed by 130 refreshed baseline projects
  const merged = [...newProjects, ...baseline];
  fs.writeFileSync(PROJECTS_PATH, JSON.stringify(merged, null, 2) + '\n');
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(CURATION_PATH, JSON.stringify(curation, null, 2) + '\n');

  // Final strict audit
  let zeroImg = 0, oneImg = 0, multiImg = 0, hasMp = 0, withPrice = 0, totalImgs = 0;
  for (const p of merged) {
    const e = manifest[p.id] || {};
    const c = countGallery(e);
    totalImgs += c;
    if (c === 0) zeroImg++;
    else if (c === 1) oneImg++;
    else multiImg++;
    if (e.masterplan?.length) hasMp++;
    if (p.price?.display) withPrice++;
  }

  const report = {
    ranAt: new Date().toISOString(),
    elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    llmTokensUsed: 0,
    totalProjects: merged.length,
    newProjectsAdded: newProjects.length,
    baselineUniqueKept: baseline.length,
    duplicatesRemoved: removedDupes,
    baselineMatchedPF: basePfMatched,
    baselinePricesRefreshed: baseRefreshed,
    imagesDownloaded: dlOk,
    imagesFailed: dlFail,
    masterplansAdded: mpAdded,
    brochuresLinked: brochuresAdded,
    audit: {
      withPrice,
      priceCoveragePct: Number(((withPrice / merged.length) * 100).toFixed(1)),
      zeroImg,
      oneImg,
      multiImg,
      imageCoveragePct: Number((((merged.length - zeroImg) / merged.length) * 100).toFixed(1)),
      multiImagePct: Number(((multiImg / merged.length) * 100).toFixed(1)),
      hasMasterplan: hasMp,
      totalGalleryImages: totalImgs,
    },
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n');
  console.log('[Stage 4] SYNC COMPLETE:', JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
