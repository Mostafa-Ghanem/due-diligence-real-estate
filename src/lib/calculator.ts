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
  developer?: string;
  sourceFilter?: '' | 'live_stock' | 'propertyfinder_unit';
  stretch?: boolean;
  sort?: 'best' | 'monthly' | 'dp' | 'price';
}

export function calcSchedule(priceEgp: number, dpPct: number, years: number) {
  const safePrice = Math.max(0, Number(priceEgp) || 0);
  const safeDpPct = Math.min(100, Math.max(0, Number(dpPct) || 0));
  const safeYears = Math.max(1, Number(years) || 1);
  const downPaymentEgp = Math.round(safePrice * (safeDpPct / 100));
  const financed = Math.max(0, safePrice - downPaymentEgp);
  const monthlyEgp = Math.round(financed / (safeYears * 12));
  const quarterlyEgp = Math.round(monthlyEgp * 3);
  return { downPaymentEgp, monthlyEgp, quarterlyEgp };
}

export function normText(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

export function filterAndSortUnits(units: InventoryUnit[], f: FilterCriteria): InventoryUnit[] {
  const mult = f.stretch ? 1.1 : 1.0;
  const qNorm = normText(f.q || '');
  const qWords = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
  const period = f.period === 'quarterly' ? 'quarterly' : 'monthly';

  const out = units.filter((u) => {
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
    if (f.dpMax && f.dpMax > 0 && u.downPaymentEgp > f.dpMax * mult) return false;
    if (f.instMax && f.instMax > 0) {
      const val = period === 'quarterly' ? u.quarterlyEgp : u.monthlyEgp;
      if (val > f.instMax * mult) return false;
    }
    return true;
  });

  if (f.sort === 'monthly') out.sort((a, b) => a.monthlyEgp - b.monthlyEgp || a.priceEgp - b.priceEgp);
  else if (f.sort === 'dp') out.sort((a, b) => a.downPaymentEgp - b.downPaymentEgp || a.priceEgp - b.priceEgp);
  else if (f.sort === 'price') out.sort((a, b) => a.priceEgp - b.priceEgp);
  else if (f.dpMax || f.instMax || f.priceMax) {
    out.sort((a, b) => (a.source === 'live_stock' ? 0 : 1) - (b.source === 'live_stock' ? 0 : 1) || b.priceEgp - a.priceEgp);
  } else {
    out.sort((a, b) => (a.source === 'live_stock' ? 0 : 1) - (b.source === 'live_stock' ? 0 : 1));
  }
  return out;
}

/** RFC-4180 aware CSV line splitter supporting quoted fields with commas (e.g. "14,500,000"). */
export function splitCsvLine(line: string): string[] {
  const res: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      res.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  res.push(cur.trim());
  return res;
}

export function parseCsvStock(csvText: string, today = new Date().toISOString().slice(0, 10)): InventoryUnit[] {
  const lines = String(csvText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const hdr = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const col = (...keys: string[]) => hdr.findIndex((h) => keys.some((k) => h.includes(k)));
  const iProj = col('project', 'المشروع', 'compound');
  const iDev = col('dev', 'المطور');
  const iArea = col('area', 'المنطقة', 'location');
  const iType = col('type', 'النوع', 'unit');
  const iBeds = col('bed', 'غرف');
  const iSqm = col('sqm', 'مساحة', 'size');
  const iPrice = col('price', 'السعر');
  const iDp = col('dp', 'down', 'مقدم');
  const iYrs = col('year', 'سنوات', 'term');
  const iDel = col('deliv', 'تسليم');

  const out: InventoryUnit[] = [];
  for (let i = 1; i < lines.length; i++) {
    const r = splitCsvLine(lines[i]!);
    const price = Number(String(iPrice >= 0 ? r[iPrice] : '').replace(/[^0-9.]/g, ''));
    if (!price || price < 300_000) continue;
    const dpPct = Number(String(iDp >= 0 ? r[iDp] : '').replace(/[^0-9.]/g, '')) || 10;
    const years = Number(String(iYrs >= 0 ? r[iYrs] : '').replace(/[^0-9.]/g, '')) || 8;
    const sched = calcSchedule(price, dpPct, years);
    const pName = (iProj >= 0 && r[iProj]) || `Live Unit ${i}`;
    out.push({
      unitId: `LIVE-${i}`,
      projectId: `LIVE-${i}`,
      projectSlug: '',
      projectNameEn: pName,
      projectNameAr: pName,
      developer: (iDev >= 0 && r[iDev]) || 'Developer',
      areaEn: (iArea >= 0 && r[iArea]) || 'Egypt',
      areaAr: (iArea >= 0 && r[iArea]) || 'مصر',
      unitTypeEn: (iType >= 0 && r[iType]) || 'Unit',
      unitTypeAr: (iType >= 0 && r[iType]) || 'وحدة',
      bedrooms: iBeds >= 0 && Number(r[iBeds]) > 0 ? Number(r[iBeds]) : null,
      bathrooms: null,
      areaSqm: iSqm >= 0 && Number(r[iSqm]) > 0 ? Math.round(Number(r[iSqm])) : null,
      priceEgp: Math.round(price),
      downPaymentPct: dpPct,
      downPaymentEgp: sched.downPaymentEgp,
      years,
      monthlyEgp: sched.monthlyEgp,
      quarterlyEgp: sched.quarterlyEgp,
      deliveryYear: iDel >= 0 && Number(r[iDel]) >= 2024 ? Number(r[iDel]) : null,
      statusCode: 'selling',
      source: 'live_stock',
      verifiedAt: today,
      floorPlanUrl: null,
      img: null,
    });
  }
  return out;
}

export function formatMoney(n: number, ar: boolean): string {
  if (!n) return '—';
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
  const lines = picks.map((u, i) =>
    ar
      ? `\n${i + 1}) *${u.projectNameAr}* (${u.areaAr} — ${u.developer})\n• الوحدة: ${u.unitTypeAr}${u.areaSqm ? ` — ${u.areaSqm} م²` : ''}${u.bedrooms ? ` — ${u.bedrooms} غرف` : ''}\n• السعر: ${formatMoney(u.priceEgp, true)}\n• المقدم (${u.downPaymentPct}%): ${formatMoney(u.downPaymentEgp, true)}\n• القسط الشهري: ${formatMoney(u.monthlyEgp, true)} (أو ${formatMoney(u.quarterlyEgp, true)} ربع سنوي) على ${u.years} سنوات${u.deliveryYear ? `\n• التسليم: ${u.deliveryYear}` : ''}`
      : `\n${i + 1}) *${u.projectNameEn}* (${u.areaEn} — ${u.developer})\n• Unit: ${u.unitTypeEn}${u.areaSqm ? ` — ${u.areaSqm} m²` : ''}${u.bedrooms ? ` — ${u.bedrooms} Beds` : ''}\n• Price: ${formatMoney(u.priceEgp, false)}\n• Down payment (${u.downPaymentPct}%): ${formatMoney(u.downPaymentEgp, false)}\n• Monthly: ${formatMoney(u.monthlyEgp, false)} (${formatMoney(u.quarterlyEgp, false)} quarterly) over ${u.years} yrs${u.deliveryYear ? `\n• Delivery: ${u.deliveryYear}` : ''}`
  );
  const foot = advisorName
    ? (ar ? `\n\nمستشارك العقاري: ${advisorName} — D.U.E Diligence` : `\n\nYour advisor: ${advisorName} — D.U.E Diligence`)
    : '';
  return head + lines.join('\n') + foot;
}
