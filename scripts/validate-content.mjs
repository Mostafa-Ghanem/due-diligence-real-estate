import fs from 'node:fs';

const projects = JSON.parse(fs.readFileSync('src/data/projects.json', 'utf8'));
const redirects = JSON.parse(fs.readFileSync('src/data/redirects.json', 'utf8'));

const required = ['id', 'slug', 'name', 'developer', 'area', 'type', 'publishDecision'];
const errors = [];
const slugs = new Set();
const ids = new Set();

for (const [i, p] of projects.entries()) {
  for (const k of required) {
    if (p[k] === undefined || p[k] === null) errors.push(`projects[${i}].${k} missing`);
  }
  if (!p.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)) {
    errors.push(`invalid slug: ${p.slug}`);
  }
  if (slugs.has(p.slug)) errors.push(`duplicate slug: ${p.slug}`);
  slugs.add(p.slug);
  if (ids.has(p.id)) errors.push(`duplicate id: ${p.id}`);
  ids.add(p.id);
  if (p.launchDate && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(p.launchDate)) {
    errors.push(`invalid launchDate on ${p.id}: ${p.launchDate}`);
  }
}

const froms = new Set();
for (const r of redirects) {
  if (froms.has(r.from)) errors.push(`duplicate redirect source: ${r.from}`);
  froms.add(r.from);
}

if (projects.length === 0) errors.push('expected at least 1 publishable project');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log(`content ok: ${projects.length} projects, ${redirects.length} redirect rules`);
