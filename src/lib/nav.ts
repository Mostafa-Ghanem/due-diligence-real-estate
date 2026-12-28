import { contentRepository } from './data/repository';
import { projectMedia } from './media';
import { areas, developerHref } from './taxonomy';

// Data for the header mega menu, computed once per build/isolate.
const all = contentRepository.all();
const cover = (list: typeof all) => list.map((x) => projectMedia(x.id).cover).find(Boolean)?.url ?? null;

export const navData = {
  total: all.length,
  launches: all.filter((x) => x.statusCode === 'new-launch').length,
  ready: all.filter((x) => x.statusCode === 'ready').length,
  areas: areas.map((a) => {
    const list = all.filter((x) => x.area.en === a.en);
    return { slug: a.slug, en: a.en, ar: a.ar, count: list.length, img: cover(list.filter((x) => x.typeCategory !== 'commercial')) ?? cover(list) };
  }),
  developers: Object.entries(all.reduce((m, x) => ((m[x.developer] = (m[x.developer] || 0) + 1), m), {} as Record<string, number>))
    .sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count, href: (lang: 'en' | 'ar') => developerHref(name, lang) })),
};
