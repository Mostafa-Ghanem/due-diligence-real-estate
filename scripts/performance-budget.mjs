import fs from 'node:fs'; import path from 'node:path';
const root='dist'; if(!fs.existsSync(root)) throw new Error('dist not found; run build first');
let total=0,max=0,maxFile='';
const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else{const s=fs.statSync(p).size;total+=s;if(s>max){max=s;maxFile=p}}}}; walk(root);
const MB=1024*1024; console.log({totalMB:(total/MB).toFixed(2),largestMB:(max/MB).toFixed(2),largest:maxFile});
if(total>15*MB) throw new Error(`dist exceeds 15MB budget: ${(total/MB).toFixed(2)}MB`);
if(max>4*MB) throw new Error(`single asset exceeds 4MB budget: ${maxFile}`);
