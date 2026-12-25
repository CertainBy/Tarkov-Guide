#!/usr/bin/env python3
"""Scan public Tarkov Wiki wikitext for in-game task guide photos."""
import argparse
import concurrent.futures
import hashlib
import json
import re
import sys
import time
import unicodedata
from pathlib import Path
from urllib.parse import quote

import requests

API = 'https://escapefromtarkov.fandom.com/api.php'
BASE = 'https://escapefromtarkov.fandom.com/wiki/'
GALLERY = re.compile(r'<gallery\b[^>]*>(.*?)</gallery\s*>', re.I | re.S)
FILE_LINK = re.compile(r'\[\[(?:File|Image):([^\]|]+)(?:\|([^\]]*))?\]\]', re.I)
MAP_WORD = re.compile(r'(?:^|[\s_.-])map(?:$|[\s_.-])', re.I)
MAP_CAPTION = re.compile(r'marked\s+on(?:\s+(?:the|a))?\s+.{0,60}\bmap\b|on the map|on map|map location|locations marked|circled on|red circle|highlighted on the map', re.I)
LINK_OPTION = re.compile(r'(?:^|\|)\s*link\s*=')
CAMEL_MAP_SUFFIX = re.compile(r'(?:Map|Maps)(?:\d+)?$', re.I)
SKIP_NAME = re.compile(r'banner|icon|_item|-icon|overview|floorplan|layout', re.I)


def safe_stem(text):
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', text).strip('-') or 'wiki-page'


def file_url(name):
    return BASE + 'File:' + quote(name.replace(' ', '_'), safe="()'!,")


def parse_images(wikitext):
    found, skipped = [], []
    for match in GALLERY.finditer(wikitext):
        for raw in match.group(1).splitlines():
            raw = raw.strip()
            if not raw or raw.startswith('#'):
                continue
            bits = raw.split('|')
            name, caption = bits[0].strip(), ' | '.join(x.strip() for x in bits[1:]).strip()
            if not re.search(r'\.(?:png|jpe?g|webp|gif)$', name, re.I):
                continue
            if is_map(name, caption):
                skipped.append((name, caption))
            elif SKIP_NAME.search(name) or LINK_OPTION.search(caption):
                continue
            else:
                found.append((name, caption))
    # Body File links are accepted only outside templates, where infobox/reward media lives.
    outside = re.sub(r'\{\{.*?\}\}', '', GALLERY.sub('', wikitext), flags=re.S)
    for m in FILE_LINK.finditer(outside):
        name, caption = m.group(1).strip(), (m.group(2) or '').replace('|', ' ').strip()
        if not re.search(r'\.(?:png|jpe?g|webp|gif)$', name, re.I):
            continue
        if is_map(name, caption):
            skipped.append((name, caption))
        elif SKIP_NAME.search(name) or LINK_OPTION.search(m.group(2) or ''):
            continue
        else:
            found.append((name, caption))
    unique, seen = [], set()
    for name, caption in found:
        key = name.casefold()
        if key not in seen:
            seen.add(key); unique.append((name, caption))
    return unique, list(dict.fromkeys(name for name, _ in skipped))


def is_map(name, caption):
    stem = Path(name).stem
    return bool(MAP_WORD.search(stem) or CAMEL_MAP_SUFFIX.search(stem) or MAP_CAPTION.search(caption))


def load_wikitext(task, cache_dir, offline, session, retries):
    title = task.get('en') or task['name']
    cache = cache_dir / (safe_stem(title) + '-' + hashlib.sha1(title.encode()).hexdigest()[:8] + '.txt')
    if cache.exists():
        return cache.read_text('utf-8'), None
    if offline:
        raise FileNotFoundError(f'cache missing for {title}')
    last = None
    titles = [title]
    stripped = re.sub(r'\s*\[PVE ZONE\]\s*$', '', title, flags=re.I)
    if stripped != title: titles.append(stripped)
    for candidate_title in titles:
      for attempt in range(retries + 1):
        try:
            response = session.get(API, params={'action':'parse','page':candidate_title,'prop':'wikitext','format':'json','formatversion':2}, timeout=(10, 45))
            if response.status_code == 403 or response.headers.get('Cf-Mitigated', '').lower() == 'challenge':
                raise RuntimeError(f'API returned HTTP {response.status_code} or Cloudflare challenge; stopped without bypassing')
            response.raise_for_status()
            data = response.json()
            wikitext = data.get('parse', {}).get('wikitext')
            if not isinstance(wikitext, str):
                raise ValueError(data.get('error', {}).get('info', 'missing parsed wikitext'))
            cache_dir.mkdir(parents=True, exist_ok=True)
            cache.write_text(wikitext, 'utf-8')
            return wikitext, None
        except RuntimeError:
            raise
        except Exception as exc:
            last = exc
            if attempt < retries:
                time.sleep(min(2 ** attempt, 8))
    raise RuntimeError(str(last))


def scan(args):
    tasks = json.loads(args.tasks.read_text('utf-8-sig'))
    rows = [t for t in tasks if any(len(g.get('points', [])) > 0 for g in t.get('goals', []))]
    if args.task_id:
        wanted = set(args.task_id); rows = [t for t in rows if t['id'] in wanted]
    if args.limit is not None:
        rows = rows[:args.limit]
    sess = requests.Session(); sess.headers['User-Agent'] = 'TarkovGuideMetadataScanner/1.0 (public MediaWiki API; contact via project repository)'
    results, failed = {}, []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1,args.workers)) as pool:
        futures = {pool.submit(load_wikitext,t,args.cache_dir,args.offline,sess,args.retries): t for t in rows}
        for future, task in futures.items():
            try:
                results[task['id']] = future.result()[0]
            except Exception as exc:
                if 'Cloudflare challenge' in str(exc):
                    for f in futures: f.cancel()
                    raise
                failed.append({'taskId':task['id'],'name':task['name'],'en':task.get('en',''),'error':str(exc)})
    candidates, map_only = [], []
    for task in rows:
        if task['id'] not in results: continue
        real, skipped = parse_images(results[task['id']])
        page_title = re.sub(r'\s*\[PVE ZONE\]\s*$', '', task.get('en') or task['name'], flags=re.I)
        base = {'taskId':task['id'],'name':task['name'],'en':task.get('en',''),'trader':task.get('trader',''),'maps':task.get('maps',[]),'wikiLink':BASE+quote(page_title.replace(' ','_'), safe="()'!,"),'goals':[{'goalId':g['id'],'name':g['name'],'points':g.get('points',[])} for g in task.get('goals',[]) if g.get('points')]}
        if real:
            base['realSceneImages'] = [{'fileName':n,'suggestedSaveName':safe_stem(Path(n).stem)+Path(n).suffix.lower(),'caption':c,'wikiFilePage':file_url(n)} for n,c in real]
            base['skippedMapImages'] = skipped
            candidates.append(base)
        else:
            map_only.append({**base,'skippedMapImages':skipped})
    summary = {'totalTasksWithPoints':len(rows),'tasksWithRealPhotos':len(candidates),'mapOnlyOrNoPhotoTasks':len(map_only)+len(failed),'totalRealSceneImages':sum(len(t['realSceneImages']) for t in candidates),'failedTasks':len(failed)}
    output = {'summary':summary,'candidates':candidates,'mapOnlyTasks':map_only,'failed':failed}
    args.out_json.parent.mkdir(parents=True,exist_ok=True); args.out_json.write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n','utf-8')
    groups = {}
    for t in candidates:
        for m in t['maps'] or ['unknown']: groups.setdefault(m,[]).append(t)
    lines = ['# Wiki 实景图候选清单','',f"坐标任务 {summary['totalTasksWithPoints']} 项，实景图任务 {summary['tasksWithRealPhotos']} 项，图片 {summary['totalRealSceneImages']} 张，失败 {summary['failedTasks']} 项。",""]
    for mapname in sorted(groups):
        lines += [f'## {mapname}','']
        for t in groups[mapname]:
            lines += [f"### {t['name']}（{t['en']}）",f"Wiki：[{t['en']}]({t['wikiLink']})"]
            for im in t['realSceneImages']:
                lines.append(f"- `{im['fileName']}`" + (f" — {im['caption']}" if im['caption'] else ''))
            lines.append('')
    args.out_md.parent.mkdir(parents=True,exist_ok=True); args.out_md.write_text('\n'.join(lines),'utf-8')
    print(json.dumps(summary,ensure_ascii=False))


def normalize_filename(value):
    return re.sub(r'[\s_]+',' ',Path(value).name).casefold().strip()


def prepare(args):
    data=json.loads(args.candidates.read_text('utf-8-sig')); tasks=json.loads(args.tasks.read_text('utf-8-sig'))
    task_by_id={t['id']:t for t in tasks}; files=[p for p in args.source_dir.rglob('*') if p.is_file()]
    byname={normalize_filename(p.name):p for p in files}; entries=[]; unmatched=[]
    for t in data.get('candidates',[]):
        source_task=task_by_id.get(t['taskId']); points=[]
        for g in t['goals']:
            for point in g.get('points',[]): points.append((g,point))
        if not points: continue
        for i,im in enumerate(t.get('realSceneImages',[])):
            path=byname.get(normalize_filename(im['fileName']))
            if not path:
                unmatched.append(im['fileName']); continue
            g,point=points[min(i,len(points)-1)]
            map_name=point[0]
            entries.append({'id':f"wiki-{safe_stem(t['en'])}-{i+1}",'taskId':t['taskId'],'goalId':g['goalId'],'map':map_name,'anchor':point[1:],'title':f"{t['name']} 實景參考 {i+1}",'summary':f"Wiki 實景圖參考，對應目標：{g['name']}",'input':str(path.resolve()),'captions':[im.get('caption','') or t['en']],'slug':f"wiki-{safe_stem(t['en'])}-{i+1}"})
    args.out_batch.parent.mkdir(parents=True,exist_ok=True); args.out_batch.write_text(json.dumps({'entries':entries},ensure_ascii=False,indent=2)+'\n','utf-8')
    print(json.dumps({'entries':len(entries),'unmatched':unmatched,'rule':'image order maps to coordinate order, then remaining images reuse the last coordinate'},ensure_ascii=False))


def main():
    p=argparse.ArgumentParser(); sub=p.add_subparsers(dest='mode')
    s=sub.add_parser('scan'); s.add_argument('--tasks',type=Path,default=Path('web/tasks.json')); s.add_argument('--cache-dir',type=Path,default=Path('.work/wiki-cache')); s.add_argument('--out-json',type=Path,default=Path('.work/wiki-guide-candidates.json')); s.add_argument('--out-md',type=Path,default=Path('.work/wiki-guide-checklist.md')); s.add_argument('--task-id',action='append'); s.add_argument('--limit',type=int); s.add_argument('--workers',type=int,default=4); s.add_argument('--retries',type=int,default=2); s.add_argument('--offline',action='store_true')
    b=sub.add_parser('prepare-batch'); b.add_argument('--candidates',type=Path,required=True); b.add_argument('--source-dir',type=Path,required=True); b.add_argument('--out-batch',type=Path,required=True); b.add_argument('--tasks',type=Path,default=Path('web/tasks.json'))
    argv = sys.argv[1:]
    if not argv or argv[0] not in ('scan', 'prepare-batch', '-h', '--help'):
        argv = ['scan'] + argv
    a = p.parse_args(argv)
    if a.mode == 'scan': scan(a)
    else: prepare(a)
if __name__=='__main__':
    try: main()
    except Exception as e: print(f'error: {e}',file=sys.stderr); sys.exit(1)



