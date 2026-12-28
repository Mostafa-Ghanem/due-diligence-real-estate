import type { Project } from './data/schema';
import type { Locale } from './routing';

export const field = (p: Project, key: string) => p.latest?.fields?.[key] ?? null;
export const fieldValue = (p: Project, key: string) => field(p, key)?.value ?? '';

// "Unit prices start from 19,000,000 EGP." -> 19000000. Per-meter prices are not parsed.
export function priceNumber(p: Project): number | null {
  const s = p.price.display || '';
  if (/per\s*(m|meter|sqm)|\/\s*m/i.test(s)) return null;
  const m = s.match(/([\d][\d,.]*)\s*(million|m\b)?/i);
  if (!m) return null;
  let n = parseFloat((m[1] ?? '').replace(/,/g, ''));
  if (m[2]) n *= 1_000_000;
  return n >= 300_000 ? n : null;
}

export function formatPrice(p: Project, locale: Locale): string {
  const n = priceNumber(p);
  if (n == null) return p.price.display ? p.price.display.replace(/\.$/, '') : '';
  const mil = n / 1_000_000;
  const v = mil >= 10 ? Math.round(mil * 10) / 10 : Math.round(mil * 100) / 100;
  return locale === 'ar' ? `${v} مليون ج.م` : `EGP ${v}M`;
}

export function downPayment(p: Project): string {
  const s = `${fieldValue(p, 'down_payment')} ${p.paymentPlan}`;
  const m = s.match(/(\d{1,2}(?:\.\d)?)\s*%/);
  return m ? `${m[1]}%` : '';
}

export function installmentYears(p: Project): number | null {
  const s = `${fieldValue(p, 'installment_years')} ${p.paymentPlan}`;
  const all = [...s.matchAll(/(\d{1,2})\s*(?:years|yrs|year|سنوات|سنة)/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n <= 20);
  return all.length ? Math.max(...all) : null;
}

export function paymentSummary(p: Project, locale: Locale): string {
  const d = downPayment(p), y = installmentYears(p);
  if (!d && !y) return '';
  if (locale === 'ar') return [d && `مقدم ${d}`, y && `حتى ${y} سنوات`].filter(Boolean).join(' · ');
  return [d && `${d} down`, y && `up to ${y} yrs`].filter(Boolean).join(' · ');
}

export function deliveryLabel(p: Project, locale: Locale): string {
  if (p.statusCode === 'ready') return locale === 'ar' ? 'جاهز للاستلام' : 'Ready to move';
  if (p.deliveryYear) return locale === 'ar' ? `استلام ${p.deliveryYear}` : `Delivery ${p.deliveryYear}`;
  return '';
}

const STATUS: Record<string, [string, string]> = {
  selling: ['Now selling', 'متاح للبيع'], 'new-launch': ['New launch', 'إطلاق جديد'],
  'under-construction': ['Under construction', 'تحت الإنشاء'], ready: ['Ready to move', 'جاهز للاستلام'],
  resale: ['Resale', 'إعادة بيع'], 'sold-out': ['Sold out', 'مباع بالكامل'],
};
export const statusLabel = (p: Project, locale: Locale) => (STATUS[p.statusCode ?? ''] ?? ['', ''])[locale === 'ar' ? 1 : 0];

export const lastVerified = (p: Project) => p.latest?.researchedAt || p.source.verifiedAt?.slice(0, 10) || p.source.date;

export function sources(p: Project): { url: string; host: string }[] {
  const urls = new Set<string>();
  if (p.latest?.officialUrl) urls.add(p.latest.officialUrl);
  for (const f of Object.values(p.latest?.fields ?? {})) urls.add(f.source);
  if (!urls.size && p.source.primary) urls.add(p.source.primary);
  return [...urls].filter((u) => /^https?:/.test(u)).map((url) => ({ url, host: new URL(url).hostname.replace(/^www\./, '') }));
}
