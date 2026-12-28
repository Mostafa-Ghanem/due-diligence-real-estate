// Merges data/research/research-2026.json (produced by the Composio job in
// scripts/composio/) into src/data/projects.json.
// Rules: a field is applied only when the research marked the result as the same
// project AND the field cites a source URL plus a verbatim evidence quote.
// Previous values are kept under `previous`, provenance under `latest`.
import fs from 'node:fs';

const FILE = 'src/data/projects.json';
const RESEARCH = 'data/research/research-2026.json';
const researchedAt = process.argv[2] || new Date().toISOString().slice(0, 10);
const projects = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const research = JSON.parse(fs.readFileSync(RESEARCH, 'utf8'));

const ok = (f) => f && typeof f.value === 'string' && f.value.trim() && /^https?:\/\//.test(f.source || '') && (f.evidence || '').trim();
const MAP = { price_from: 'price', payment_plan: 'paymentPlan', delivery: 'delivery', status: 'status', unit_types: 'unitTypes', project_area: 'projectArea' };
const stats = { applied: 0, skipped: 0, fields: {} };
const report = [];

for (const p of projects) {
  const r = research[p.id]?.result;
  if (!r || r.same_project !== true || !r.fields) { stats.skipped++; report.push(`| ${p.id} | ${p.name.en} | skipped | ${r?.parse_error ? 'parse error' : r?.same_project === false ? 'different project' : 'no result'} |`); continue; }
  const accepted = Object.fromEntries(Object.entries(r.fields).filter(([, f]) => ok(f)));
  if (!Object.keys(accepted).length) { stats.skipped++; report.push(`| ${p.id} | ${p.name.en} | skipped | no cited fields |`); continue; }

  p.previous ??= { price: p.price.display, paymentPlan: p.paymentPlan, delivery: p.delivery, status: p.status, unitTypes: p.unitTypes, projectArea: p.projectArea, source: { ...p.source } };
  for (const [k, key] of Object.entries(MAP)) {
    const f = accepted[k];
    if (!f) continue;
    if (key === 'price') p.price = { display: f.value, basis: accepted.price_range ? `Range: ${accepted.price_range.value}` : p.price.basis };
    else p[key] = f.value;
    stats.fields[k] = (stats.fields[k] || 0) + 1;
  }
  const sources = [...new Set(Object.values(accepted).map((f) => f.source))];
  const official = r.official_url && /^https?:\/\//.test(r.official_url) ? r.official_url : null;
  p.source = { primary: official || sources[0], secondary: sources.find((s) => s !== (official || sources[0])) || '', date: r.as_of || researchedAt, verifiedAt: researchedAt };
  p.latest = { researchedAt, officialUrl: official, asOf: r.as_of || null, fields: accepted, notes: r.notes || '' };
  p.dataState = 'REFRESHED 2026 - NEEDS HUMAN REVIEW';
  stats.applied++;
  report.push(`| ${p.id} | ${p.name.en} | applied | ${Object.keys(accepted).join(', ')} |`);
}

fs.writeFileSync(FILE, JSON.stringify(projects, null, 2) + '\n');
fs.mkdirSync('docs/refresh', { recursive: true });
fs.writeFileSync(`docs/refresh/research-${researchedAt}.md`, `# 2026 research merge — ${researchedAt}

Applied: ${stats.applied} · Skipped: ${stats.skipped}

Fields applied: ${Object.entries(stats.fields).map(([k, v]) => `${k} ${v}`).join(' · ')}

Every applied value carries its source URL and an evidence quote in \`projects[].latest.fields\`.
Old values are kept in \`projects[].previous\`. Status: needs human review before launch.

| ID | Project | Result | Fields |
|---|---|---|---|
${report.join('\n')}
`);
console.log(stats);
