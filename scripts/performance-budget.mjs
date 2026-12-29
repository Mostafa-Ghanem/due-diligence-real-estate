import fs from 'node:fs'; import path from 'node:path'; import { gzipSync } from 'node:zlib';
const root='dist'; if(!fs.existsSync(root)) throw new Error('dist not found; run build first');
const MB=1024*1024;
// Project photos (dist/media) are loaded on demand, so they have their own limit instead of the page budget.
// Raise MEDIA_LIMIT_MB on purpose when the catalogue grows.
const PAGE_LIMIT_MB=15, FILE_LIMIT_MB=4, MEDIA_LIMIT_MB=480;
const mediaDir=path.join(root,'media'), workerDir=path.join(root,'_worker.js');
let total=0,max=0,maxFile='',media=0;
const walk=(d,kind)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  const k=p===mediaDir?'media':p===workerDir?'worker':kind;
  if(e.isDirectory()){walk(p,k);continue}
  if(k==='media'){media+=fs.statSync(p).size;continue}
  // Worker code never reaches the browser; count it gzipped.
  const s=k==='worker'?gzipSync(fs.readFileSync(p)).length:fs.statSync(p).size;
  total+=s;if(s>max){max=s;maxFile=p}}};
walk(root,'page');
console.log({totalMB:(total/MB).toFixed(2),largestMB:(max/MB).toFixed(2),largest:maxFile,mediaMB:(media/MB).toFixed(2)});
if(total>PAGE_LIMIT_MB*MB) throw new Error(`dist (without media, worker gzipped) exceeds ${PAGE_LIMIT_MB}MB budget: ${(total/MB).toFixed(2)}MB`);
if(max>FILE_LIMIT_MB*MB) throw new Error(`single asset exceeds ${FILE_LIMIT_MB}MB budget: ${maxFile}`);
if(media>MEDIA_LIMIT_MB*MB) throw new Error(`dist/media exceeds its ${MEDIA_LIMIT_MB}MB image budget: ${(media/MB).toFixed(2)}MB. Raise MEDIA_LIMIT_MB in scripts/performance-budget.mjs if the growth is intended.`);
