exec(open('/mnt/files/bm/job.py').read())
import sys
todo=[x for x in projects if '_b' not in manifest.get(x['id'],{})]
print('todo',len(todo),flush=True)
def one(x):
    try: media_b(x)
    except Exception as e: print('ERR',x['id'],e,flush=True)
    ckpt(); print('done',x['id'],flush=True)
with ThreadPoolExecutor(2) as ex: list(ex.map(one,todo))
print('FINISHED',flush=True)
