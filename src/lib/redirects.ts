import raw from '../data/redirects.json';
import { redirectsSchema } from './data/schema';
const rules = redirectsSchema.parse(raw);
const normalize = (p: string) => {
  if (!p.startsWith('/')) p = `/${p}`;
  if (p !== '/' && !p.endsWith('/')) p += '/';
  // Legacy Arabic slugs arrive percent-encoded in either case or already decoded, depending on the runtime.
  try { p = decodeURI(p); } catch { /* keep raw */ }
  return p.toLowerCase();
};
const byPath = new Map(rules.map((r) => [normalize(r.from), r]));
export const redirectRuleFor = (pathname: string) => byPath.get(normalize(pathname));
export const redirectRules = rules;
