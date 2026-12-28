def research_project(p):
    q=f"{p['name']['en']} {p['developer']} {p['area']['en']} Egypt price payment plan delivery 2026"
    res,err=run_composio_tool('COMPOSIO_SEARCH_WEB',{'query':q})
    if err: return {'error':str(err)}
    cits=(res.get('data',res) or {}).get('citations',[])[:8]
    dev=norm(p['developer'].split()[0])
    cits.sort(key=lambda c:(0 if dev and dev in norm(c.get('url','')) else 1, 0 if '2026' in (str(c.get('publishedDate',''))+c.get('title','')) else 1))
    urls=[c['url'] for c in cits[:4]]
    time.sleep(0.6)
    res2,err2=run_composio_tool('COMPOSIO_SEARCH_FETCH_URL_CONTENT',{'urls':urls,'max_characters':7000,'extras':{'imageLinks':25,'links':40}})
    pages=(res2 or {}).get('data',{}).get('results',[]) if not err2 else []
    docs=[]; images=[]; links=[]
    for pg in pages:
        docs.append({'url':pg.get('url'),'publishedDate':pg.get('publishedDate'),'text':(pg.get('text') or '')[:7000]})
        ex=pg.get('extras') or {}
        images+=[dict(url=u,page=pg.get('url')) for u in ex.get('imageLinks',[]) or []]
        links+=[u for u in ex.get('links',[]) or [] if u.lower().split('?')[0].endswith('.pdf')]
    current={k:p.get(k) for k in ['status','delivery','paymentPlan','unitTypes','projectArea']}; current['price']=p['price']['display']
    prompt=("You extract verified real-estate facts for an Egyptian project. Use ONLY the source texts. Today is 2026-10-06. "
      "Prefer the developer's official site; prefer the most recent info (2026). If sources conflict, pick the most recent and official. "
      "Never guess: use null when not stated. Every non-null field MUST cite the exact source url and a short verbatim evidence quote. "
      "Set same_project=false if the sources describe a different project.\n"
      f"Project: {p['name']['en']} | Developer: {p['developer']} | Area: {p['area']['en']}\nCurrent data: {json.dumps(current,ensure_ascii=False)}\n"
      "Return JSON only: {\"same_project\":bool,\"official_url\":str|null,\"fields\":{\"price_from\":F,\"price_range\":F,\"down_payment\":F,\"installment_years\":F,\"payment_plan\":F,\"delivery\":F,\"status\":F,\"unit_types\":F,\"unit_areas\":F,\"project_area\":F,\"location\":F,\"amenities\":F,\"overview\":F},\"as_of\":str|null,\"notes\":str} "
      "where F = {\"value\":str,\"source\":url,\"evidence\":str,\"date\":str|null} or null. 'overview' = 2-3 factual sentences in English.\n\nSOURCES:\n"+json.dumps(docs,ensure_ascii=False)[:60000])
    out,e3=invoke_llm(prompt)
    try: parsed=json.loads(re.search(r'\{.*\}',out,re.S).group(0))
    except Exception: parsed={'parse_error':str(out)[:500]}
    return {'query':q,'sources':urls,'result':parsed,'images':images[:40],'pdfs':list(dict.fromkeys(links))[:5]}
STAT={'r':0,'b':0,'state':'running','err':0}
def one(x):
    try:
        if x['id'] not in research: research[x['id']]=research_project(x)
        STAT['r']+=1
        if '_b' not in manifest.get(x['id'],{}): media_b(x)
        STAT['b']+=1
    except Exception as e: STAT['err']+=1; STAT['last']=str(e)[:200]
    ckpt()
def runner():
    todo=[x for x in projects if x['id'] not in research or '_b' not in manifest.get(x['id'],{})]
    STAT['todo']=len(todo)
    with ThreadPoolExecutor(3) as ex: list(ex.map(one,todo))
    STAT['state']='finished'
