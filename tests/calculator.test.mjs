import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  calcSchedule,
  filterAndSortUnits,
  parseCsvStock,
  splitCsvLine,
  formatMoney,
  buildClientQuote,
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
    deliveryYear: 2029, statusCode: 'selling', source: 'propertyfinder_unit',
    verifiedAt: '2026-12-28', floorPlanUrl: null,
  },
  {
    unitId: 'U-2', projectId: 'P-2', projectSlug: 'il-bosco',
    projectNameEn: 'Il Bosco New Capital', projectNameAr: 'البوسكو العاصمة الإدارية',
    developer: 'Misr Italia', areaEn: 'New Capital City', areaAr: 'العاصمة الإدارية',
    unitTypeEn: 'Apartment', unitTypeAr: 'شقة',
    bedrooms: 2, bathrooms: 2, areaSqm: 125,
    priceEgp: 5_000_000, downPaymentPct: 5, downPaymentEgp: 250_000,
    years: 10, monthlyEgp: 39_583, quarterlyEgp: 118_749,
    deliveryYear: 2026, statusCode: 'ready', source: 'propertyfinder_unit',
    verifiedAt: '2026-12-28', floorPlanUrl: null,
  },
  {
    unitId: 'LIVE-1', projectId: 'LIVE-1', projectSlug: '',
    projectNameEn: 'VIP Live Villa', projectNameAr: 'فيلا مخزون حي',
    developer: 'Palm Hills', areaEn: 'Sheikh Zayed', areaAr: 'الشيخ زايد',
    unitTypeEn: 'Villa', unitTypeAr: 'فيلا',
    bedrooms: 4, bathrooms: 5, areaSqm: 320,
    priceEgp: 20_000_000, downPaymentPct: 10, downPaymentEgp: 2_000_000,
    years: 8, monthlyEgp: 187_500, quarterlyEgp: 562_500,
    deliveryYear: 2028, statusCode: 'selling', source: 'live_stock',
    verifiedAt: '2026-12-28', floorPlanUrl: null,
  },
];

describe('Calculator Schedule Math', () => {
  it('computes exact down payment, monthly, and quarterly installments', () => {
    const s = calcSchedule(10_000_000, 10, 8);
    assert.equal(s.downPaymentEgp, 1_000_000);
    assert.equal(s.monthlyEgp, 93_750);
    assert.equal(s.quarterlyEgp, 281_250);
  });

  it('handles 0% down payment and guards invalid years safely', () => {
    const s = calcSchedule(6_000_000, 0, 5);
    assert.equal(s.downPaymentEgp, 0);
    assert.equal(s.monthlyEgp, 100_000);
    assert.equal(s.quarterlyEgp, 300_000);
    const guard = calcSchedule(-500, 150, 0);
    assert.equal(guard.downPaymentEgp, 0);
    assert.equal(guard.monthlyEgp, 0);
  });
});

describe('Budget Matching & Stretch Tolerance Scenarios', () => {
  it('filters strictly by down payment and monthly installment without stretch', () => {
    const res = filterAndSortUnits(SAMPLE_UNITS, { dpMax: 950_000, instMax: 90_000, period: 'monthly', stretch: false });
    assert.deepEqual(res.map((u) => u.unitId), ['U-2']);
  });

  it('includes units within +10% flexibility when stretch=true', () => {
    // 950_000 * 1.1 = 1_045_000 (>= 1_000_000) and 90_000 * 1.1 = 99_000 (>= 93_750)
    const res = filterAndSortUnits(SAMPLE_UNITS, { dpMax: 950_000, instMax: 90_000, period: 'monthly', stretch: true });
    assert.deepEqual(res.map((u) => u.unitId), ['U-1', 'U-2']);
  });

  it('switches cleanly to quarterly installment comparison', () => {
    const res = filterAndSortUnits(SAMPLE_UNITS, { instMax: 120_000, period: 'quarterly', stretch: false });
    assert.deepEqual(res.map((u) => u.unitId), ['U-2']);
  });

  it('supports combined Arabic/English search, area, bedrooms, delivery, and live_stock priority', () => {
    const arHit = filterAndSortUnits(SAMPLE_UNITS, { q: 'البوسكو العاصمة', beds: 2, deliveryMax: 2026 });
    assert.deepEqual(arHit.map((u) => u.unitId), ['U-2']);

    const defaultSort = filterAndSortUnits(SAMPLE_UNITS, { sort: 'best' });
    assert.equal(defaultSort[0].unitId, 'LIVE-1');

    const byMonthly = filterAndSortUnits(SAMPLE_UNITS, { sort: 'monthly' });
    assert.equal(byMonthly[0].unitId, 'U-2');
  });
});

describe('RFC-4180 CSV Developer Stock Import', () => {
  it('parses quoted numbers with commas and ignores invalid/low-price rows', () => {
    const csv = [
      'project,developer,area,type,bedrooms,sqm,price,dp_pct,years,delivery',
      '"Zed East","Ora","New Cairo","Apartment",3,165,"14,500,000",10,8,2029',
      'Bad Row,Dev,Cairo,Apt,1,50,1000,5,5,2028',
    ].join('\n');
    const parsed = parseCsvStock(csv, '2026-12-28');
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].projectNameEn, 'Zed East');
    assert.equal(parsed[0].priceEgp, 14_500_000);
    assert.equal(parsed[0].downPaymentEgp, 1_450_000);
    assert.equal(parsed[0].source, 'live_stock');
    assert.deepEqual(splitCsvLine('"A, B",C,"D""E"'), ['A, B', 'C', 'D"E']);
  });
});

describe('Client Quote Builder & Live Inventory Integrity', () => {
  it('formats EN and AR client quotes with client and advisor names', () => {
    const qAr = buildClientQuote([SAMPLE_UNITS[0]], { ar: true, clientName: 'أ. أحمد', advisorName: 'مصطفى' });
    assert.match(qAr, /أهلاً أ\. أحمد/);
    assert.match(qAr, /الباتيو تاون سايد/);
    assert.match(qAr, /مصطفى/);

    const qEn = buildClientQuote([SAMPLE_UNITS[1]], { ar: false, clientName: 'Ahmed' });
    assert.match(qEn, /Hello Ahmed/);
    assert.match(qEn, /Il Bosco New Capital/);
    assert.equal(formatMoney(14_500_000, false), 'EGP 14.5M');
  });

  it('validates all live rows in src/data/inventory.json have positive math consistency', () => {
    const inv = JSON.parse(fs.readFileSync('src/data/inventory.json', 'utf8'));
    assert.ok(inv.length >= 600, `Expected >= 600 inventory units, got ${inv.length}`);
    for (const u of inv) {
      assert.ok(u.priceEgp >= 300_000, `Invalid price on ${u.unitId}`);
      assert.ok(u.monthlyEgp > 0 && u.quarterlyEgp >= u.monthlyEgp * 3 - 3, `Invalid schedule on ${u.unitId}`);
      assert.ok(u.downPaymentEgp >= 0 && u.downPaymentEgp <= u.priceEgp, `Invalid DP on ${u.unitId}`);
    }
  });
});
