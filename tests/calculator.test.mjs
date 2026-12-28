import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  calcSchedule,
  filterAndSortUnits,
  groupUnitsByProject,
  isWithinBudget,
  overBudgetDelta,
  parseCsvStock,
  parseCsvRows,
  parseBudgetInput,
  formatMoney,
  buildClientQuote,
  escapeHtml,
  safeUrl,
} from '../src/lib/calculator.ts';

const SAMPLE_UNITS = [
  {
    unitId: 'U-1', projectId: 'P-1', projectSlug: 'el-patio',
    projectNameEn: 'El Patio Town Side', projectNameAr: 'الباتيو تاون سايد',
    developer: 'La Vista Developments', areaEn: 'New Cairo', areaAr: 'القاهرة الجديدة',
    unitTypeEn: 'Townhouse', unitTypeAr: 'تاون هاوس',
    bedrooms: 3, bathrooms: 4, areaSqm: 225,
    priceEgp: 10_000_000, downPaymentPct: 10, downPaymentEgp: 1_000_000,
    years: 8, monthlyEgp: 93_750, quarterlyEgp: 281_250,
    deliveryYear: 2029, statusCode: 'selling', assumedTerms: false, source: 'propertyfinder_unit',
    verifiedAt: '2026-12-28', floorPlanUrl: null,
  },
  {
    unitId: 'U-2', projectId: 'P-2', projectSlug: 'il-bosco',
    projectNameEn: 'Il Bosco New Capital', projectNameAr: 'البوسكو العاصمة الإدارية',
    developer: 'Misr Italia', areaEn: 'New Capital City', areaAr: 'العاصمة الإدارية',
    unitTypeEn: 'Apartment', unitTypeAr: 'شقة',
    bedrooms: 2, bathrooms: 2, areaSqm: 125,
    priceEgp: 5_000_000, downPaymentPct: 0, downPaymentEgp: 0,
    years: 10, monthlyEgp: 41_667, quarterlyEgp: 125_001,
    deliveryYear: 2026, statusCode: 'ready', assumedTerms: false, source: 'propertyfinder_unit',
    verifiedAt: '2026-12-28', floorPlanUrl: null,
  },
  {
    unitId: 'U-SOLD', projectId: 'P-3', projectSlug: 'sold-proj',
    projectNameEn: 'Sold Project', projectNameAr: 'مشروع مباع',
    developer: 'Dev', areaEn: 'New Cairo', areaAr: 'القاهرة الجديدة',
    unitTypeEn: 'Apartment', unitTypeAr: 'شقة',
    bedrooms: 2, bathrooms: 2, areaSqm: 120,
    priceEgp: 4_000_000, downPaymentPct: 10, downPaymentEgp: 400_000,
    years: 8, monthlyEgp: 37_500, quarterlyEgp: 112_500,
    deliveryYear: 2026, statusCode: 'sold-out', assumedTerms: true, source: 'project_starting_price',
    verifiedAt: '2026-12-28', floorPlanUrl: null,
  },
];

describe('Security & HTML Escaping', () => {
  it('escapes XSS payloads and validates URLs', () => {
    const escaped = escapeHtml('<img src=x onerror="alert(1)">');
    assert.ok(!escaped.includes('<img'));
    assert.ok(escaped.includes('&lt;img'));
    assert.equal(safeUrl('javascript:alert(1)'), null);
    assert.equal(safeUrl('https://example.com/plan.webp'), 'https://example.com/plan.webp');
    assert.equal(safeUrl('/media/foo.webp'), '/media/foo.webp');
  });
});

describe('Calculator Schedule Math & Formatting', () => {
  it('computes exact down payment, monthly, and quarterly schedules', () => {
    const s = calcSchedule(10_000_000, 10, 8);
    assert.equal(s.downPaymentEgp, 1_000_000);
    assert.equal(s.monthlyEgp, 93_750);
    assert.equal(s.quarterlyEgp, 281_250);
  });

  it('formats 0 EGP explicitly instead of dash', () => {
    assert.equal(formatMoney(0, false), 'EGP 0');
    assert.equal(formatMoney(0, true), '0 ج.م');
    assert.equal(formatMoney(null, false), '—');
  });

  it('parses human budget formats including dots, spaces, k/ألف, m/مليون, and Arabic digits', () => {
    assert.equal(parseBudgetInput('1.000.000'), 1_000_000);
    assert.equal(parseBudgetInput('1 000 000'), 1_000_000);
    assert.equal(parseBudgetInput('500.000'), 500_000);
    assert.equal(parseBudgetInput('500k'), 500_000);
    assert.equal(parseBudgetInput('65 ألف'), 65_000);
    assert.equal(parseBudgetInput('1.5m'), 1_500_000);
    assert.equal(parseBudgetInput('1.5 مليون'), 1_500_000);
    assert.equal(parseBudgetInput('١٬٠٠٠٬٠٠٠'), 1_000_000);
    assert.equal(parseBudgetInput(''), null);
  });
});

describe('Filtering, Ready-Only, and Sold-Out Exclusion', () => {
  it('excludes sold-out units by default and supports readyOnly', () => {
    const all = filterAndSortUnits(SAMPLE_UNITS, {});
    assert.deepEqual(all.map((u) => u.unitId), ['U-1', 'U-2']);
    const ready = filterAndSortUnits(SAMPLE_UNITS, { readyOnly: true });
    assert.deepEqual(ready.map((u) => u.unitId), ['U-2']);
  });

  it('respects strict vs +10% stretch budget matching and sorts in-budget strictly before stretch', () => {
    const strict = filterAndSortUnits(SAMPLE_UNITS, { dpMax: 950_000, instMax: 90_000, stretch: false });
    assert.deepEqual(strict.map((u) => u.unitId), ['U-2']);
    const stretched = filterAndSortUnits(SAMPLE_UNITS, { dpMax: 950_000, instMax: 90_000, stretch: true });
    // U-2 is strictly in-budget so it MUST appear before U-1 (which is +10% stretch)
    assert.deepEqual(stretched.map((u) => u.unitId), ['U-2', 'U-1']);
    assert.equal(isWithinBudget(SAMPLE_UNITS[1], { dpMax: 950_000, instMax: 90_000 }), true);
    assert.equal(isWithinBudget(SAMPLE_UNITS[0], { dpMax: 950_000, instMax: 90_000 }), false);
    assert.equal(overBudgetDelta(SAMPLE_UNITS[0], { dpMax: 950_000, instMax: 90_000 }).dpOver, 50_000);
  });

  it('groups by project preserving best unit first and never groups live_stock rows', () => {
    const dupes = [
      SAMPLE_UNITS[0],
      { ...SAMPLE_UNITS[0], unitId: 'U-1B', priceEgp: 9_000_000 },
      { ...SAMPLE_UNITS[1], unitId: 'LIVE-X', source: 'live_stock' },
      { ...SAMPLE_UNITS[1], unitId: 'LIVE-Y', source: 'live_stock' },
    ];
    const grouped = groupUnitsByProject(dupes);
    assert.equal(grouped.length, 3);
    assert.equal(grouped[0].lead.unitId, 'U-1');
    assert.equal(grouped[0].extras.length, 1);
  });
});

describe('RFC-4180 CSV Import Edge Cases (Opus Audit Regressions)', () => {
  it('preserves explicit 0% down payment instead of defaulting to 10%', () => {
    const csv = 'project,price,dp_pct,years\nZeroDP,25000000,0,10\n';
    const res = parseCsvStock(csv, '2026-12-28');
    assert.equal(res.error, null);
    assert.equal(res.units[0].downPaymentPct, 0);
    assert.equal(res.units[0].downPaymentEgp, 0);
    assert.equal(res.units[0].assumedTerms, false);
  });

  it('treats down_payment > 100 as EGP amount rather than 1,450,000% and rejects > price', () => {
    const csv = 'project,price,down_payment,years\nAmtRow,14500000,1450000,8\nBadRow,5000000,9000000,8\n';
    const res = parseCsvStock(csv, '2026-12-28');
    assert.equal(res.units.length, 1);
    assert.equal(res.skipped, 1);
    assert.equal(res.units[0].downPaymentPct, 10);
    assert.equal(res.units[0].downPaymentEgp, 1_450_000);
  });

  it('does not confuse delivery_year/price_per_sqm/area_sqm/unit_price columns', () => {
    const csv = 'project,area_sqm,location,unit_price,unit_type,price_per_sqm,total_price,delivery_year,years\n"Smart Tower","1,165","القاهرة الجديدة",9999999,Office,95000,"14.5M",2029,7\n';
    const res = parseCsvStock(csv, '2026-12-28');
    assert.equal(res.error, null);
    assert.equal(res.units[0].areaEn, 'New Cairo');
    assert.equal(res.units[0].areaSqm, 1165);
    assert.equal(res.units[0].unitTypeEn, 'Office');
    assert.equal(res.units[0].priceEgp, 14_500_000);
    assert.equal(res.units[0].years, 7);
    assert.equal(res.units[0].deliveryYear, 2029);
  });

  it('supports Arabic-Indic digits, Arabic headers, multiline quoted fields, CR-only, and unique batch IDs', () => {
    const csv = 'اسم المشروع,سعر الوحدة,المقدم,سنوات\r"مشروع\rمتعدد الأسطر",١٢٠٠٠٠٠٠,١٠,٨\r';
    const r1 = parseCsvStock(csv, '2026-12-28');
    const r2 = parseCsvStock(csv, '2026-12-28');
    assert.equal(r1.units.length, 1);
    assert.equal(r1.units[0].priceEgp, 12_000_000);
    assert.notEqual(r1.units[0].unitId, r2.units[0].unitId);
    assert.equal(parseCsvRows('a,b\rc,d').length, 2);
  });

  it('rejects >100% down payments, parses "165 m²" without multiplying by 1M, and keeps El Shorouk distinct from New Cairo', () => {
    const csv = [
      'project,area,sqm,price,dp_pct,years',
      'BadPct1,New Cairo,165 m²,14500000,150%,8',
      'BadPct2,New Cairo,165 m²,14500000,150,8',
      'GoodRow,El Shorouk,"165 m²","١٤٬٥٠٠٬٠٠٠",10,8',
      'CapRow,"العاصمة الإدارية",120 m,7300000,1000000,8',
    ].join('\n');
    const res = parseCsvStock(csv, '2026-12-28');
    assert.equal(res.units.length, 2);
    assert.equal(res.skipped, 2);
    assert.equal(res.units[0].areaEn, 'El Shorouk');
    assert.equal(res.units[0].areaSqm, 165);
    assert.equal(res.units[0].priceEgp, 14_500_000);
    assert.equal(res.units[1].areaEn, 'New Capital City');
    assert.equal(res.units[1].areaSqm, 120);
    assert.equal(res.units[1].downPaymentEgp, 1_000_000);
  });

  it('returns an explicit error when 0 valid units import', () => {
    const res = parseCsvStock('project,price\nTooCheap,500\n');
    assert.equal(res.units.length, 0);
    assert.ok(res.error);
    assert.equal(res.skipped, 1);
  });
});

describe('Quote Builder & Live Inventory Integrity', () => {
  it('labels assumed payment terms clearly in quotes', () => {
    const q = buildClientQuote([SAMPLE_UNITS[2]], { ar: true, clientName: 'أ. كريم' });
    assert.match(q, /تقديري/);
  });

  it('validates all rows in src/data/inventory.json', () => {
    const inv = JSON.parse(fs.readFileSync('src/data/inventory.json', 'utf8'));
    assert.ok(inv.length >= 600);
    for (const u of inv) {
      assert.ok(u.priceEgp >= 300_000);
      assert.ok(u.monthlyEgp > 0);
      assert.ok(typeof u.assumedTerms === 'boolean');
    }
  });
});
