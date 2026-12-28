// Cloudflare Pages: keep _routes.json small. Astro lists every _redirects source as an exclude,
// and long percent-encoded Arabic paths break the 100-character rule limit. _redirects is applied
// by Pages before the worker anyway, so only static asset folders need excluding.
import { writeFileSync } from 'node:fs';
writeFileSync('dist/_routes.json', JSON.stringify({
  version: 1,
  include: ['/*'],
  exclude: ['/_astro/*', '/media/*', '/brand/*', '/favicon.svg', '/favicon.ico', '/favicon.png', '/apple-touch-icon.png', '/robots.txt'],
}, null, 2) + '\n');
console.log('dist/_routes.json rewritten');
