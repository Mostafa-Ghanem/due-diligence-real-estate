// Cloudflare Pages post-build:
// 1. Copy media/projects into dist/media cleanly on every OS (avoids Windows/Linux git symlink breakage).
// 2. Keep dist/_routes.json small so static assets (/media/*, /brand/*, /_astro/*) bypass the Worker.
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';

if (existsSync('dist/media')) {
  rmSync('dist/media', { recursive: true, force: true });
}
if (existsSync('media/projects')) {
  cpSync('media/projects', 'dist/media', { recursive: true });
  console.log('copied media/projects -> dist/media');
}
if (existsSync('media/developers')) {
  cpSync('media/developers', 'dist/media/developers', { recursive: true });
  console.log('copied media/developers -> dist/media/developers');
}

writeFileSync('dist/_routes.json', JSON.stringify({
  version: 1,
  include: ['/*'],
  exclude: ['/_astro/*', '/media/*', '/brand/*', '/favicon.svg', '/favicon.ico', '/favicon.png', '/apple-touch-icon.png', '/robots.txt'],
}, null, 2) + '\n');
console.log('dist/_routes.json rewritten');
