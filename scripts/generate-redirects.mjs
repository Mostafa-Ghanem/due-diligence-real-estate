import fs from 'node:fs';

const rules = JSON.parse(fs.readFileSync('src/data/redirects.json', 'utf8'));
const lines = ['# Generated from Redirect Map 2026. 410 rules are handled by Astro middleware.'];

for (const r of rules) {
  if (r.action === '301' && r.to) lines.push(`${r.from} ${r.to} 301`);
}

fs.mkdirSync('public', { recursive: true });
fs.writeFileSync('public/_redirects', lines.join('\n') + '\n');

console.log(`generated ${lines.length - 1} redirect rules`);
