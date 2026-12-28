import pilot from '../data/content/pilot.json';

export interface Editorial {
  name?: string; overview?: string; location?: string; unitTypes?: string[]; unitAreas?: string; projectArea?: string;
  amenities?: string[]; paymentPlan?: string; delivery?: string; status?: string;
  highlights?: string[]; watch?: string[]; suitedFor?: string;
}
const data = pilot as unknown as Record<string, { ar?: Editorial; en?: Editorial }>;

// Hand-written copy (see src/data/content/pilot.json); only covers reviewed projects.
export const editorial = (id: string, lang: 'en' | 'ar'): Editorial => data[id]?.[lang] ?? {};
export const hasEditorial = (id: string) => Boolean(data[id]);
