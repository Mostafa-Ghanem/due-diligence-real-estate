// Normalizes projects.json in place: canonical area names (en/ar), a typeCategory,
// a statusCode enum and a deliveryYear. Raw status/delivery text is kept untouched.
import fs from 'node:fs';

const FILE = 'src/data/projects.json';
const projects = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const AREAS = {
  'New Capital City': 'العاصمة الإدارية', 'New Capital': 'العاصمة الإدارية',
  'New Cairo': 'القاهرة الجديدة', 'North Coast': 'الساحل الشمالي', 'Sheikh Zayed': 'الشيخ زايد',
  'Ain Sokhna': 'العين السخنة', '6th of October City': 'السادس من أكتوبر',
};
const AREA_CANONICAL = { 'New Capital': 'New Capital City' };

function typeCategory(t) {
  const s = t.toLowerCase();
  if (/vacation|coastal|resort|beach/.test(s)) return 'vacation';
  if (/commercial|administrative|medical|\bmall\b|business|tower/.test(s) && !/residen/.test(s)) return 'commercial';
  if (/mixed/.test(s)) return 'mixed';
  if (/residen|villa|compound/.test(s)) return 'residential';
  return 'other';
}

function statusCode(s, delivery) {
  const t = `${s} ${delivery}`.toLowerCase();
  if (/resale/.test(t)) return 'resale';
  if (/sold out/.test(s.toLowerCase())) return 'sold-out';
  const st = s.toLowerCase();
  const readyText = /ready|delivered|handover|immediate|operational/;
  if (readyText.test(st) && !/under construction|active|selling|extension/.test(st)) return 'ready';
  if ((!st || st === 'unknown') && readyText.test(t)) return 'ready';
  if (/under construction|construction|excavation/.test(s.toLowerCase())) return 'under-construction';
  if (/launch|unveil|announc/.test(s.toLowerCase())) return 'new-launch';
  if (/active|selling|for sale|listing/.test(s.toLowerCase())) return 'selling';
  return 'unknown';
}

function deliveryYear(d) {
  const years = (d.match(/20[2-3]\d/g) || []).map(Number);
  return years.length ? Math.max(...years) : null;
}

for (const p of projects) {
  const area = AREA_CANONICAL[p.area.en] ?? p.area.en;
  p.area = { en: area, ar: AREAS[area] ?? p.area.ar };
  p.typeCategory = typeCategory(`${p.type.en} ${p.name.en}`);
  p.statusCode = statusCode(p.status || '', p.delivery || '');
  p.deliveryYear = deliveryYear(p.delivery || '');
}

fs.writeFileSync(FILE, JSON.stringify(projects, null, 2) + '\n');
const c = (k) => Object.entries(projects.reduce((a, p) => ((a[p[k]] = (a[p[k]] || 0) + 1), a), {}));
console.log('typeCategory', c('typeCategory'), '\nstatusCode', c('statusCode'));
