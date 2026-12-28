const url = process.env.CONTENT_SYNC_URL;
const token = process.env.CONTENT_SYNC_TOKEN;
if (!url) {
  console.log('CONTENT_SYNC_URL not configured; keeping committed verified snapshot.');
  process.exit(0);
}
const res = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
if (!res.ok) throw new Error(`content sync failed: ${res.status}`);
const data = await res.json();
if (!Array.isArray(data.projects) || !Array.isArray(data.redirects)) {
  throw new Error('sync payload must contain projects[] and redirects[]');
}
const fs = await import('node:fs');
fs.writeFileSync('src/data/projects.json', JSON.stringify(data.projects, null, 2) + '\n');
fs.writeFileSync('src/data/redirects.json', JSON.stringify(data.redirects, null, 2) + '\n');
console.log(`synced ${data.projects.length} projects and ${data.redirects.length} redirects`);
