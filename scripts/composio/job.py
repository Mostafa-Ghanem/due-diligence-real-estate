import json, os, re, io, csv, time, base64, hashlib, unicodedata, threading, requests
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
projects=json.load(open('/mnt/files/bm/in/projects.json'))
assets=list(csv.DictReader(open('/mnt/files/bm/in/assets.csv',encoding='utf-8-sig')))
OUT='/mnt/files/bm/media'; MPATH='/mnt/files/bm/manifest.json'; RPATH='/mnt/files/bm/research.json'
manifest=json.load(open(MPATH)) if os.path.exists(MPATH) else {}
research=json.load(open(RPATH)) if os.path.exists(RPATH) else {}
LOCK=threading.Lock()
def ckpt():
    with LOCK:
        json.dump(manifest,open(MPATH+'.tmp','w')); os.replace(MPATH+'.tmp',MPATH)
        json.dump(research,open(RPATH+'.tmp','w'),ensure_ascii=False); os.replace(RPATH+'.tmp',RPATH)
UA={'User-Agent':'Mozilla/5.0 (compatible; BemarkerMediaBot/1.0)'}
norm=lambda s: re.sub(r'[^a-z0-9]','',unicodedata.normalize('NFD',s.lower()))
CATS=[('masterplan',r'master\s*-?plan|master_plan|site-?plan|layout|/mp\.'),('floorplans',r'floor\s*-?plan|floor_plan|unit-?plan|typical'),('interior',r'interior|living|bedroom|kitchen|bath|reception'),('amenities',r'amenit|pool|club|gym|lagoon|park|landscape|beach'),('exterior',r'exterior|facade|aerial|view|render|building|villa|tower|hero')]
def cat(h):
    for c,rx in CATS:
        if re.search(rx,h,re.I): return c
    return 'gallery'
MAXN=12; MINW=1000
def save(p,c,entry,seen):
    try:
        r=requests.get(c['url'],headers=UA,timeout=25)
        if len(r.content)>20e6: return None
        if r.status_code!=200: return None
        b=r.content; sha=hashlib.sha1(b).hexdigest()
        if sha in seen: return None
        d=f"{OUT}/{p['slug']}"
        if c.get('pdf') or 'pdf' in r.headers.get('content-type',''):
            if len(b)>25e6 or not b.startswith(b'%PDF'): return None
            k='brochure'; f=f"{d}/{k}/{sha[:10]}.pdf"; os.makedirs(os.path.dirname(f),exist_ok=True); open(f,'wb').write(b); w=h=None
        else:
            Image.MAX_IMAGE_PIXELS=60_000_000
            im=Image.open(io.BytesIO(b)); im.draft('RGB',(2400,2400))
            if im.size[0]*im.size[1]>30e6 or getattr(im,'n_frames',1)>1: return None
            if max(im.size)<MINW: return None
            im=im.convert('RGB'); im.thumbnail((1920,1920))
            k='hero' if c['hint'].startswith('hero') and not entry.get('hero') else cat(c['hint'])
            f=f"{d}/{k}/{sha[:10]}.webp"; os.makedirs(os.path.dirname(f),exist_ok=True); im.save(f,'WEBP',quality=76,method=5); w,h=im.size
        seen.add(sha)
        return k,dict(file=f"projects/{p['slug']}/{k}/{os.path.basename(f)}",source=c['url'],page=c.get('page'),sha1=sha,width=w,height=h,decision=c.get('decision','SCRAPED'),sourceType=c.get('sourceType','SOURCE_PAGE'),fetchedAt='2026-10-06',reviewed=False)
    except Exception: return None
def run_project(p,cands):
    entry=manifest.setdefault(p['id'],{}); seen={a['sha1'] for k,v in entry.items() if not k.startswith('_') for a in v}
    n=sum(len(v) for k,v in entry.items() if k not in('brochure',) and not k.startswith('_'))
    for c in cands:
        if c.get('pdf'):
            if len(entry.get('brochure',[]))>=2: continue
        elif n>=MAXN: continue
        res=save(p,c,entry,seen)
        if res:
            k,a=res; entry.setdefault(k,[]).append(a)
            if k!='brochure': n+=1
    return n
JUNK=re.compile(r'logo|icon|sprite|avatar|placeholder|favicon|whatsapp|facebook|instagram|\.svg|\.gif|thumb|-\d{2,3}x\d{2,3}\.|flag|badge|payment|qr',re.I)
def media_b(p):
    rs=research.get(p['id']) or {}
    off=(rs.get('result') or {}).get('official_url') or ''
    offhost=re.sub(r'^https?://(www\.)?','',off).split('/')[0]
    imgs=[i for i in rs.get('images',[]) if not JUNK.search(i['url'])]
    imgs.sort(key=lambda i:0 if offhost and offhost in i['url']+i['page'] else 1)
    c=[dict(url=u,hint='brochure',pdf=True,page=u,decision='WEB_2026',sourceType='WEB_PDF') for u in rs.get('pdfs',[])]
    c+=[dict(url=i['url'],hint=i['url'],page=i['page'],decision='WEB_2026',sourceType='OFFICIAL_WEB' if offhost and offhost in i['page'] else 'THIRD_PARTY_WEB') for i in imgs]
    run_project(p,c); manifest[p['id']]['_b']=[]
