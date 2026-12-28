export interface InventoryUnit {
  unitId: string;
  projectId: string;
  projectSlug: string;
  projectNameEn: string;
  projectNameAr: string;
  developer: string;
  areaEn: string;
  areaAr: string;
  unitTypeEn: string;
  unitTypeAr: string;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number | null;
  priceEgp: number;
  downPaymentPct: number;
  downPaymentEgp: number;
  years: number;
  monthlyEgp: number;
  quarterlyEgp: number;
  deliveryYear: number | null;
  statusCode: string;
  assumedTerms?: boolean;
  source: string;
  verifiedAt: string;
  floorPlanUrl: string | null;
  img?: string | null;
}

export interface FilterCriteria {
  q?: string;
  dpMax?: number;
  instMax?: number;
  period?: 'monthly' | 'quarterly';
  priceMax?: number;
  area?: string;
  type?: string;
  beds?: number;
  deliveryMax?: number;
  readyOnly?: boolean;
  includeSoldOut?: boolean;
  developer?: string;
  sourceFilter?: '' | 'live_stock' | 'propertyfinder_unit';
  stretch?: boolean;
  sort?: 'best' | 'monthly' | 'dp' | 'price';
}

export interface CsvImportResult {
  units: InventoryUnit[];
  skipped: number;
  error: string | null;
}

export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeUrl(u: unknown): string | null {
  const s = String(u ?? '').trim();
  if (!s) return null;
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return null;
}

export function normalizeDigits(s: unknown): string {
  return String(s ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/٬/g, ',')
    .replace(/٫/g, '.');
}

export function parseNumericValue(raw: unknown, allowMillions = false): number | null {
  const s = normalizeDigits(raw).trim();
  if (!s) return null;
  const re = allowMillions
    ? /(-?[\d][\d,.]*)\s*(m\b|million|مليون)?/i
    : /(-?[\d][\d,.]*)/;
  const m = s.match(re);
  if (!m) return null;
  let n = parseFloat(m[1]!.replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  if (allowMillions && m[2]) n *= 1_000_000;
  return n;
}

/** Parse user-typed budget input: supports Arabic digits, spaces (1 000 000), dots as thousands (1.000.000), commas, k/ألف, m/مليون. */
export function parseBudgetInput(raw: unknown): number | null {
  const s = normalizeDigits(raw).trim();
  if (!s) return null;
  // Collapse internal spaces between digits (e.g. "1 000 000" -> "1000000"), Safari <16.4 safe (no lookbehind)
  const compact = s.replace(/(\d)\s+(?=\d)/g, '$1');
  const m = compact.match(/(-?[\d][\d,.]*)\s*(m\b|million|مليون|k\b|thousand|ألف|الف)?/i);
  if (!m) return null;
  let numStr = m[1]!.replace(/,/g, '');
  // Repeated dots (e.g. 1.000.000) or single dot with 3 trailing digits and no multiplier (e.g. 500.000) are thousands separators
  if ((numStr.match(/\./g)?.length ?? 0) > 1 || (!m[2] && /^\d{1,3}\.\d{3}$/.test(numStr))) {
    numStr = numStr.replace(/\./g, '');
  }
  let n = parseFloat(numStr);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'm' || unit === 'million' || unit === 'مليون') n *= 1_000_000;
  else if (unit === 'k' || unit === 'thousand' || unit === 'ألف' || unit === 'الف') n *= 1_000;
  return Math.round(n);
}

export function calcSchedule(priceEgp: number, dpPct: number, years: number) {
  const safePrice = Math.max(0, Number(priceEgp) || 0);
  const safeDpPct = Math.min(100, Math.max(0, Number(dpPct) || 0));
  const safeYears = Math.max(1, Number(years) || 1);
  const downPaymentEgp = Math.round(safePrice * (safeDpPct / 100));
  const financed = Math.max(0, safePrice - downPaymentEgp);
  const monthlyEgp = Math.round(financed / (safeYears * 12));
  const quarterlyEgp = Math.round(monthlyEgp * 3);
  return { downPaymentEgp, monthlyEgp, quarterlyEgp, dpPct: safeDpPct, years: safeYears };
}

export function normText(s: string): string {
  return normalizeDigits(s)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

const AREA_ALIASES: [RegExp, string, string][] = [
  [/new\s*cairo|القاهرة\s*الجديد|التجمع/i, 'New Cairo', 'القاهرة الجديدة'],
  [/mostakbal|المستقبل/i, 'Mostakbal City', 'المستقبل سيتي'],
  [/shorouk|الشروق/i, 'El Shorouk', 'الشروق'],
  [/new\s*(?:administrative\s*)?capital|العاصم[ةه]\s*ال[إا]داري/i, 'New Capital City', 'العاصمة الإدارية'],
  [/north\s*coast|الساحل\s*الشمالي|ر[أا]س\s*الحكم|العلمين/i, 'North Coast', 'الساحل الشمالي'],
  [/zayed|زايد/i, 'Sheikh Zayed', 'الشيخ زايد'],
  [/october|[أا]كتوبر/i, '6th of October City', 'السادس من أكتوبر'],
  [/sokhna|السخن[ةه]/i, 'Ain Sokhna', 'العين السخنة'],
];

export function normalizeArea(raw: string): { en: string; ar: string } {
  const s = String(raw || '').trim();
  if (!s) return { en: 'Egypt', ar: 'مصر' };
  for (const [re, en, ar] of AREA_ALIASES) {
    if (re.test(s)) return { en, ar };
  }
  return { en: s, ar: s };
}

export function isWithinBudget(u: InventoryUnit, f: FilterCriteria): boolean {
  const period = f.period === 'quarterly' ? 'quarterly' : 'monthly';
  if (f.priceMax && f.priceMax > 0 && u.priceEgp > f.priceMax) return false;
  if (f.dpMax != null && f.dpMax > 0 && u.downPaymentEgp > f.dpMax) return false;
  if (f.instMax && f.instMax > 0) {
    const val = period === 'quarterly' ? u.quarterlyEgp : u.monthlyEgp;
    if (val > f.instMax) return false;
  }
  return true;
}

export function overBudgetDelta(u: InventoryUnit, f: FilterCriteria): { dpOver: number; instOver: number; priceOver: number } {
  const period = f.period === 'quarterly' ? 'quarterly' : 'monthly';
  const instVal = period === 'quarterly' ? u.quarterlyEgp : u.monthlyEgp;
  return {
    dpOver: f.dpMax && f.dpMax > 0 && u.downPaymentEgp > f.dpMax ? Math.round(u.downPaymentEgp - f.dpMax) : 0,
    instOver: f.instMax && f.instMax > 0 && instVal > f.instMax ? Math.round(instVal - f.instMax) : 0,
    priceOver: f.priceMax && f.priceMax > 0 && u.priceEgp > f.priceMax ? Math.round(u.priceEgp - f.priceMax) : 0,
  };
}

export interface GroupedUnit {
  lead: InventoryUnit;
  extras: InventoryUnit[];
}

export function groupUnitsByProject(units: InventoryUnit[]): GroupedUnit[] {
  const groups: GroupedUnit[] = [];
  const byProj = new Map<string, GroupedUnit>();
  for (const u of units) {
    if (u.source === 'live_stock') {
      groups.push({ lead: u, extras: [] });
      continue;
    }
    const existing = byProj.get(u.projectId);
    if (existing) {
      existing.extras.push(u);
    } else {
      const g: GroupedUnit = { lead: u, extras: [] };
      byProj.set(u.projectId, g);
      groups.push(g);
    }
  }
  return groups;
}

export function filterAndSortUnits(units: InventoryUnit[], f: FilterCriteria): InventoryUnit[] {
  const mult = f.stretch ? 1.1 : 1.0;
  const qNorm = normText(f.q || '');
  const qWords = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
  const period = f.period === 'quarterly' ? 'quarterly' : 'monthly';

  const out = units.filter((u) => {
    if (!f.includeSoldOut && u.statusCode === 'sold-out') return false;
    if (f.readyOnly && u.statusCode !== 'ready') return false;
    if (qWords.length) {
      const hay = normText(`${u.projectNameEn} ${u.projectNameAr} ${u.developer} ${u.areaEn} ${u.areaAr} ${u.unitTypeEn} ${u.unitTypeAr}`);
      if (!qWords.every((w) => hay.includes(w))) return false;
    }
    if (f.area && u.areaEn !== f.area) return false;
    if (f.type && u.unitTypeEn !== f.type) return false;
    if (f.developer && u.developer !== f.developer) return false;
    if (f.sourceFilter && u.source !== f.sourceFilter) return false;
    if (f.beds && (u.bedrooms == null || u.bedrooms < f.beds)) return false;
    if (f.deliveryMax && (!u.deliveryYear || u.deliveryYear > f.deliveryMax)) return false;
    if (f.priceMax && f.priceMax > 0 && u.priceEgp > f.priceMax * mult) return false;
    if (f.dpMax != null && f.dpMax > 0 && u.downPaymentEgp > f.dpMax * mult) return false;
    if (f.instMax && f.instMax > 0) {
      const val = period === 'quarterly' ? u.quarterlyEgp : u.monthlyEgp;
      if (val > f.instMax * mult) return false;
    }
    return true;
  });

  // Always place strictly in-budget units BEFORE stretch (+10% over budget) units
  const inB = (u: InventoryUnit) => (isWithinBudget(u, f) ? 0 : 1);

  if (f.sort === 'monthly') out.sort((a, b) => inB(a) - inB(b) || a.monthlyEgp - b.monthlyEgp || a.priceEgp - b.priceEgp);
  else if (f.sort === 'dp') out.sort((a, b) => inB(a) - inB(b) || a.downPaymentEgp - b.downPaymentEgp || a.priceEgp - b.priceEgp);
  else if (f.sort === 'price') out.sort((a, b) => inB(a) - inB(b) || a.priceEgp - b.priceEgp);
  else if (f.dpMax || f.instMax || f.priceMax) {
    out.sort((a, b) => inB(a) - inB(b) || (a.source === 'live_stock' ? 0 : 1) - (b.source === 'live_stock' ? 0 : 1) || b.priceEgp - a.priceEgp);
  } else {
    out.sort((a, b) => (a.source === 'live_stock' ? 0 : 1) - (b.source === 'live_stock' ? 0 : 1));
  }
  return out;
}

/** Full RFC-4180 CSV parser supporting multiline quoted fields, CRLF/LF/CR, escaped quotes, and BOM. */
export function parseCsvRows(csvText: string): string[][] {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQ = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  row.push(cur.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

export function splitCsvLine(line: string): string[] {
  return parseCsvRows(line)[0] ?? [];
}

function findCol(headers: string[], exactAliases: string[], includePatterns: RegExp[], excludePatterns: RegExp[] = []): number {
  const normH = headers.map((h) => normText(h).replace(/[_-]+/g, ' '));
  // 1) Exact match first
  for (const alias of exactAliases) {
    const a = normText(alias).replace(/[_-]+/g, ' ');
    const idx = normH.findIndex((h) => h === a);
    if (idx >= 0) return idx;
  }
  // 2) Guarded pattern match
  for (const pat of includePatterns) {
    const idx = normH.findIndex((h) => pat.test(h) && !excludePatterns.some((ex) => ex.test(h)));
    if (idx >= 0) return idx;
  }
  return -1;
}

let importBatchSeq = 0;

export function parseCsvStock(csvText: string, today = new Date().toISOString().slice(0, 10)): CsvImportResult {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { units: [], skipped: 0, error: 'CSV must contain a header row and at least one data row.' };
  }
  const hdr = rows[0]!;
  const iProj = findCol(hdr, ['project', 'project name', 'compound', 'المشروع', 'اسم المشروع'], [/project|compound|مشروع/]);
  const iDev = findCol(hdr, ['developer', 'dev', 'المطور', 'الشركة المطورة'], [/developer|\bdev\b|مطور/]);
  const iArea = findCol(hdr, ['area', 'location', 'city', 'المنطقه', 'الموقع'], [/\barea\b|location|city|منطق|موقع/], [/sqm|m2|size|مساح|unit/]);
  const iType = findCol(hdr, ['type', 'unit type', 'property type', 'النوع', 'نوع الوحده'], [/\btype\b|نوع/], [/price|سعر/]);
  const iBeds = findCol(hdr, ['bedrooms', 'beds', 'br', 'غرف', 'عدد الغرف'], [/bed|غرف/]);
  const iSqm = findCol(hdr, ['sqm', 'area sqm', 'bua', 'size', 'المساحه', 'مساحه'], [/sqm|bua|size|m2|مساح/], [/price|per|سعر/]);
  const iPrice = findCol(hdr, ['price', 'total price', 'unit price', 'السعر', 'سعر الوحده', 'اجمالي السعر'], [/price|سعر/], [/(?:per|\/)\s*(?:sqm|m2|m\b|meter)|متر|down|مقدم/]);
  const iDp = findCol(hdr, ['dp pct', 'dp', 'down payment', 'down payment pct', 'المقدم', 'نسبه المقدم'], [/\bdp\b|down\s*payment|مقدم/]);
  const iYrs = findCol(hdr, ['years', 'installment years', 'term', 'سنوات', 'سنوات التقسيط'], [/year|term|سنوات|سنه/], [/deliv|handover|تسليم/]);
  const iDel = findCol(hdr, ['delivery', 'delivery year', 'handover', 'التسليم', 'سنه التسليم'], [/deliv|handover|تسليم/]);

  if (iPrice < 0) {
    return { units: [], skipped: rows.length - 1, error: 'Missing required price column (e.g. price / total_price / السعر).' };
  }

  const batchId = `${Date.now().toString(36)}-${++importBatchSeq}`;
  const out: InventoryUnit[] = [];
  let skipped = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const price = parseNumericValue(r[iPrice], true);
    if (price == null || price < 300_000) {
      skipped++;
      continue;
    }

    // Down payment: preserve explicit 0%, reject >100% or implausible amounts (<1% of price or >price)
    const dpRaw = iDp >= 0 ? normalizeDigits(r[iDp] ?? '').trim() : '';
    let dpPct = 10;
    let exactDpEgp: number | null = null;
    let assumedDp = false;
    if (dpRaw === '') {
      assumedDp = true;
    } else {
      const hasPctSign = dpRaw.includes('%');
      const parsedDp = parseNumericValue(dpRaw, !hasPctSign);
      if (parsedDp == null || parsedDp < 0) {
        assumedDp = true;
      } else if (hasPctSign) {
        if (parsedDp > 100) { skipped++; continue; }
        dpPct = parsedDp;
      } else if (parsedDp > 100) {
        if (parsedDp > price || parsedDp < price * 0.01) { skipped++; continue; }
        exactDpEgp = Math.round(parsedDp);
        dpPct = Math.round((parsedDp / price) * 1000) / 10;
      } else {
        dpPct = parsedDp;
      }
    }

    // Installment years: default to 8 only when blank/invalid; reject unrealistic years (>25)
    const yrsRaw = iYrs >= 0 ? normalizeDigits(r[iYrs] ?? '').trim() : '';
    let years = 8;
    let assumedYrs = false;
    if (yrsRaw === '') {
      assumedYrs = true;
    } else {
      const parsedYrs = parseNumericValue(yrsRaw, false);
      if (parsedYrs == null || parsedYrs < 1 || parsedYrs > 25) {
        assumedYrs = true;
      } else {
        years = Math.round(parsedYrs);
      }
    }

    const sched = calcSchedule(price, dpPct, years);
    if (exactDpEgp != null) {
      sched.downPaymentEgp = exactDpEgp;
      sched.monthlyEgp = Math.round(Math.max(0, price - exactDpEgp) / (sched.years * 12));
      sched.quarterlyEgp = Math.round(sched.monthlyEgp * 3);
    }
    const pName = (iProj >= 0 && r[iProj]) || `Live Unit ${i}`;
    const areaObj = normalizeArea(iArea >= 0 ? r[iArea] || '' : '');
    const bedsVal = iBeds >= 0 ? parseNumericValue(r[iBeds], false) : null;
    const sqmVal = iSqm >= 0 ? parseNumericValue(r[iSqm], false) : null;
    const delVal = iDel >= 0 ? parseNumericValue(r[iDel], false) : null;
    const unitType = (iType >= 0 && r[iType]) || 'Unit';

    out.push({
      unitId: `LIVE-${batchId}-${i}`,
      projectId: `LIVE-${batchId}-${i}`,
      projectSlug: '',
      projectNameEn: pName,
      projectNameAr: pName,
      developer: (iDev >= 0 && r[iDev]) || 'Developer',
      areaEn: areaObj.en,
      areaAr: areaObj.ar,
      unitTypeEn: unitType,
      unitTypeAr: unitType,
      bedrooms: bedsVal != null && bedsVal > 0 ? Math.round(bedsVal) : null,
      bathrooms: null,
      areaSqm: sqmVal != null && sqmVal > 0 ? Math.round(sqmVal) : null,
      priceEgp: Math.round(price),
      downPaymentPct: sched.dpPct,
      downPaymentEgp: sched.downPaymentEgp,
      years: sched.years,
      monthlyEgp: sched.monthlyEgp,
      quarterlyEgp: sched.quarterlyEgp,
      deliveryYear: delVal != null && delVal >= 2024 && delVal <= 2040 ? Math.round(delVal) : null,
      statusCode: 'selling',
      assumedTerms: assumedDp || assumedYrs,
      source: 'live_stock',
      verifiedAt: today,
      floorPlanUrl: null,
      img: null,
    });
  }

  if (out.length === 0) {
    return { units: [], skipped, error: 'No valid units imported (prices must be >= EGP 300,000).' };
  }
  return { units: out, skipped, error: null };
}

export function formatMoney(n: number | null | undefined, ar: boolean): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n === 0) return ar ? '0 ج.م' : 'EGP 0';
  if (n >= 1e6) {
    const v = Math.round((n / 1e6) * 100) / 100;
    return ar ? `${v} مليون ج.م` : `EGP ${v}M`;
  }
  return ar ? `${Math.round(n).toLocaleString('en-US')} ج.م` : `EGP ${Math.round(n).toLocaleString('en-US')}`;
}

export function buildClientQuote(picks: InventoryUnit[], opts: { ar: boolean; clientName?: string; advisorName?: string }): string {
  const { ar, clientName, advisorName } = opts;
  const greet = clientName
    ? (ar ? `أهلاً ${clientName}،\n` : `Hello ${clientName},\n`)
    : '';
  const head = ar
    ? `${greet}*عرض ترشيحات عقارية — D.U.E Diligence Real Estate*\n`
    : `${greet}*Curated Property Shortlist — D.U.E Diligence Real Estate*\n`;
  const lines = picks.map((u, i) => {
    const estNote = u.assumedTerms ? (ar ? ' (تقديري)' : ' (est.)') : '';
    return ar
      ? `\n${i + 1}) *${u.projectNameAr}* (${u.areaAr} — ${u.developer})\n• الوحدة: ${u.unitTypeAr}${u.areaSqm ? ` — ${u.areaSqm} م²` : ''}${u.bedrooms ? ` — ${u.bedrooms} غرف` : ''}\n• السعر: ${formatMoney(u.priceEgp, true)}\n• المقدم (${u.downPaymentPct}%${estNote}): ${formatMoney(u.downPaymentEgp, true)}\n• القسط الشهري: ${formatMoney(u.monthlyEgp, true)} (أو ${formatMoney(u.quarterlyEgp, true)} ربع سنوي) على ${u.years} سنوات${estNote}${u.deliveryYear ? `\n• التسليم: ${u.deliveryYear}` : ''}`
      : `\n${i + 1}) *${u.projectNameEn}* (${u.areaEn} — ${u.developer})\n• Unit: ${u.unitTypeEn}${u.areaSqm ? ` — ${u.areaSqm} m²` : ''}${u.bedrooms ? ` — ${u.bedrooms} Beds` : ''}\n• Price: ${formatMoney(u.priceEgp, false)}\n• Down payment (${u.downPaymentPct}%${estNote}): ${formatMoney(u.downPaymentEgp, false)}\n• Monthly: ${formatMoney(u.monthlyEgp, false)} (${formatMoney(u.quarterlyEgp, false)} quarterly) over ${u.years} yrs${estNote}${u.deliveryYear ? `\n• Delivery: ${u.deliveryYear}` : ''}`;
  });
  const foot = advisorName
    ? (ar ? `\n\nمستشارك العقاري: ${advisorName} — D.U.E Diligence` : `\n\nYour advisor: ${advisorName} — D.U.E Diligence`)
    : '';
  return head + lines.join('\n') + foot;
}
