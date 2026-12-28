import type { APIRoute } from 'astro';
import { contentRepository } from '../lib/data/repository';
import { areas, developers } from '../lib/taxonomy';
import { lastVerified } from '../lib/facts';

export const GET: APIRoute = ({ url }) => {
  const origin = url.origin && url.origin !== 'null' ? url.origin : 'https://due-diligence-real-estate.pages.dev';
  const today = new Date().toISOString().slice(0, 10);
  const rows: { loc: string; lastmod: string; priority: string }[] = [];

  const add = (path: string, lastmod = today, priority = '0.7') => {
    rows.push({ loc: `${origin}${path}`, lastmod, priority });
  };

  // Core bilingual routes (intentionally excludes internal /advisor/)
  add('/', today, '1.0');
  add('/ar/', today, '1.0');
  add('/projects/', today, '0.9');
  add('/ar/projects/', today, '0.9');
  add('/calculator/', today, '0.9');
  add('/ar/calculator/', today, '0.9');

  for (const a of areas) {
    add(`/areas/${a.slug}/`, today, '0.8');
    add(`/ar/areas/${a.slug}/`, today, '0.8');
  }

  for (const d of developers()) {
    add(`/developers/${d.slug}/`, today, '0.7');
    add(`/ar/developers/${d.slug}/`, today, '0.7');
  }

  for (const p of contentRepository.all()) {
    const lm = (lastVerified(p) || today).slice(0, 10);
    add(`/projects/${p.slug}/`, lm, '0.8');
    add(`/ar/projects/${p.slug}/`, lm, '0.8');
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    rows
      .map(
        (r) =>
          `  <url><loc>${r.loc}</loc><lastmod>${r.lastmod}</lastmod><priority>${r.priority}</priority></url>`
      )
      .join('\n') +
    `\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
};
