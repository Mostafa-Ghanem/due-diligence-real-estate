import { contentRepository } from './data/repository';
import areaContent from '../data/content/areas.json';
import developerLogos from '../data/developers-logos.json';

export const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-');

export interface AreaInfo { slug: string; en: string; ar: string; content: { en: AreaCopy; ar: AreaCopy } }
export interface AreaCopy { intro: string; subAreas: string[]; faqs: [string, string][] }
const copy = areaContent as unknown as Record<string, { en: string; ar: string; content: { en: AreaCopy; ar: AreaCopy } }>;

export const areas: AreaInfo[] = Object.entries(copy).map(([slug, v]) => ({ slug, ...v }));
export const areaBySlug = (slug: string) => areas.find((a) => a.slug === slug);
export const areaByName = (en: string) => areas.find((a) => a.en === en);
export const areaHref = (en: string, lang: 'en' | 'ar') => { const a = areaByName(en); return a ? `${lang === 'ar' ? '/ar' : ''}/areas/${a.slug}/` : `${lang === 'ar' ? '/ar' : ''}/projects/?area=${encodeURIComponent(en)}`; };

export const developers = () => {
  const map = new Map<string, string>();
  for (const p of contentRepository.all()) map.set(slugify(p.developer), p.developer);
  return [...map].map(([slug, name]) => ({ slug, name }));
};
export const developerBySlug = (slug: string) => developers().find((d) => d.slug === slug);
export const developerHref = (name: string, lang: 'en' | 'ar') => `${lang === 'ar' ? '/ar' : ''}/developers/${slugify(name)}/`;
const logoMap = developerLogos as Record<string, string>;
export const developerLogo = (name: string): string | null => logoMap[slugify(name)] ?? null;
