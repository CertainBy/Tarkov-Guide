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
MAP_WORD = re.compile(r'\bmap\b', re.I)
MAP_CAPTION = re.compile(r'marked\s+on(?:\s+(?:the|a))?\s+.{0,60}\bmap\b|on the map|on map|map location|locations marked|circled on|red circle|highlighted on the map|map of (?:the )?(?:location|area|map)|extract zone map|area map', re.I)
LINK_OPTION = re.compile(r'(?:^|\|)\s*link\s*=')
CAMEL_MAP_SUFFIX = re.compile(r'(?:Map|Maps)(?:\d+)?$', re.I)
SKIP_NAME = re.compile(r'banner|icon|_item|-icon|overview|floorplan|layout', re.I)


def safe_stem(text):
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', text).strip('-') or 'wiki-page'


def file_url(name):
    return BASE + 'File:' + quote(name.replace(' ', '_'), safe="()'!,")


def plain_wikitext(text):
    text = re.sub(r'\[\[([^\]|]+)\|([^\]]+)\]\]', r'\2', text)
    text = re.sub(r'\[\[([^\]]+)\]\]', r'\1', text)
    text = re.sub(r'<[^>]+>', ' ', text)
    text = re.sub(r'\{\{.*?\}\}', ' ', text, flags=re.S)
    text = re.sub(r"'{2,}", '', text)
    return re.sub(r'[\s*#;|]+', ' ', text).strip()


def image_context(wikitext, position):
    heading_re = re.compile(r'^[ \t]*(={2,6})[ \t]*(.*?)[ \t]*\1[ \t]*$', re.M)
    headings = [m for m in heading_re.finditer(wikitext, 0, position)]
    top = next((m for m in reversed(headings) if len(m.group(1)) == 2), None)
    sub = next((m for m in reversed(headings) if len(m.group(1)) > 2), None)
    active = [m for m in (top, sub) if m is not None]
    section = ' '.join(plain_wikitext(m.group(2)) for m in active)
    start = active[-1].end() if active else max(0, position-800)
    previous = wikitext[start:position].rsplit('\n\n', 1)[-1]
    paragraph = plain_wikitext(GALLERY.sub(' ', previous))
    return ' '.join(x for x in (section, paragraph) if x)[-1200:]


def parse_images(wikitext):
    found, skipped = [], []
    for match in GALLERY.finditer(wikitext):
        context = image_context(wikitext, match.start())
        for raw in match.group(1).splitlines():
            raw = raw.strip()
            if not raw or raw.startswith('#'):
                continue
            name, separator, caption = raw.partition('|')
            name, caption = name.strip(), caption.strip() if separator else ''
            name = re.sub(r'^(?:File|Image):', '', name, flags=re.I)
            if not re.search(r'\.(?:png|jpe?g|webp|gif)$', name, re.I):
                continue
            if is_map(name, caption):
                skipped.append((name, caption))
            elif SKIP_NAME.search(name) or LINK_OPTION.search(caption):
                continue
            else:
                found.append((name, caption, context))
    outside = re.sub(r'\{\{.*?\}\}', '', GALLERY.sub('', wikitext), flags=re.S)
    for m in FILE_LINK.finditer(outside):
        name = re.sub(r'^(?:File|Image):', '', m.group(1).strip(), flags=re.I)
        caption = (m.group(2) or '').replace('|', ' ').strip()
        if not re.search(r'\.(?:png|jpe?g|webp|gif)$', name, re.I):
            continue
        if is_map(name, caption):
            skipped.append((name, caption))
        elif SKIP_NAME.search(name) or LINK_OPTION.search(m.group(2) or ''):
            continue
        else:
            found.append((name, caption, image_context(outside, m.start())))
    unique, seen = [], set()
    for name, caption, context in found:
        key = name.casefold()
        if key not in seen:
            seen.add(key); unique.append((name, caption, context))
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


def clean_caption(value):
    value = re.sub(r'\[\[([^\]|]+)\|([^\]]+)\]\]', r'\2', value)
    value = re.sub(r'\[\[([^\]]+)\]\]', r'\1', value)
    value = re.sub(r'<[^>]+>', ' ', value)
    value = re.sub(r"'{2,}", '', value)
    return re.sub(r'\s+', ' ', value).strip(' |')



def parse_imageinfo_response(data, chunk):
    aliases={}
    for section in ('normalized','redirects'):
      for row in data.get('query',{}).get(section,[]): aliases[row.get('from','')]=row.get('to','')
    def canonical(title):
      seen=set()
      for _ in range(8):
        if title in seen: break
        seen.add(title)
        nxt=aliases.get(title)
        if not nxt or nxt==title: break
        title=nxt
      return title
    result={}
    for page in data.get('query',{}).get('pages',[]):
      title=page.get('title','')
      info=(page.get('imageinfo') or [{}])[0]
      record={'url':info.get('url'),'width':info.get('width'),'height':info.get('height')}
      valid=(isinstance(record['url'],str) and record['url'].startswith('https://static.wikia.nocookie.net/') and
             isinstance(record['width'],int) and record['width']>0 and isinstance(record['height'],int) and record['height']>0)
      for original in chunk:
        wanted=canonical('File:'+original).casefold()
        if wanted==canonical(title).casefold(): result[normalize_filename(original)]=record if valid else None
    for original in chunk: result.setdefault(normalize_filename(original),None)
    return result

def imageinfo_lookup(names, cache_path, offline, workers=4, retries=2):
    try: cache = json.loads(cache_path.read_text('utf-8'))
    except (FileNotFoundError, ValueError): cache = {}
    wanted = {normalize_filename(n): n for n in names}
    missing = [n for key, n in wanted.items() if key not in cache]
    if missing and offline: raise RuntimeError(f'imageinfo cache missing for {len(missing)} files in offline mode')
    session = requests.Session(); session.headers['User-Agent'] = 'TarkovGuideMetadataScanner/1.0 (public MediaWiki API; contact via project repository)'
    chunks = [missing[i:i+50] for i in range(0, len(missing), 50)]
    def fetch(chunk):
      last = None
      for attempt in range(retries+1):
        try:
          response=session.get(API,params={'action':'query','prop':'imageinfo','iiprop':'url|size','titles':'|'.join('File:'+n for n in chunk),'format':'json','formatversion':2},timeout=(10,45))
          if response.status_code == 403 or response.headers.get('Cf-Mitigated','').lower() == 'challenge':
            raise RuntimeError(f'API returned HTTP {response.status_code} or Cloudflare challenge; stopped without bypassing')
          response.raise_for_status(); return response.json()
        except RuntimeError: raise
        except Exception as exc:
          last=exc
          if attempt<retries: time.sleep(min(2**attempt,8))
      raise RuntimeError(str(last))
    for chunk in chunks:
      data=fetch(chunk)
      cache.update(parse_imageinfo_response(data,chunk))
    cache_path.parent.mkdir(parents=True,exist_ok=True); cache_path.write_text(json.dumps(cache,ensure_ascii=False,indent=2)+'\n','utf-8')
    return cache


def goal_candidates(task):
    goals=[]
    pure_non_location = re.compile(
      r'\u4e0a\u4ea4|\u4ea4\u4ed8|\u8f6c\u4ea4|hand over|turn in|deliver|submit|'
      r'\u51fb\u6740|\u6d88\u706d|\u6740\u6b7b|kill|eliminate|destroy|'
      r'\u5b58\u6d3b\u5e76\u64a4\u79bb|\u6210\u529f\u64a4\u79bb|\u64a4\u79bb|survive.*extract|extract successfully|'
      r'\u8fbe\u5230.{0,8}(?:\u7b49\u7ea7|\u4fe1\u4efb\u5ea6)|reach.{0,16}(?:level|loyalty|rep)|'
      r'\u62e5\u6709|\u8d2d\u4e70|\u5236\u9020|\u8df3\u86a4\u5e02\u573a|own |purchase|buy |craft|flea market', re.I)
    location_action = re.compile(
      r'\u627e\u5230|\u627e\u5bfb|\u641c\u5bfb|\u5b9a\u4f4d|\u53d6\u5f97|\u83b7\u5f97|\u8fdb\u5165|'
      r'\u653e\u7f6e|\u57cb\u653e|\u68c0\u67e5|\u67e5\u770b|\u524d\u5f80|\u89e3\u9501|\u53d1\u73b0|'
      r'\u6807\u8bb0|\u85cf\u533f|\u8bbf\u95ee|\u4fee\u590d|\u8c03\u67e5|\u5bfb\u627e|'
      r'find|search|locate|obtain|acquire|enter|place|plant|check|inspect|go to|unlock|discover|mark|stash|visit|repair|investigate', re.I)
    for goal in task.get('goals',[]):
      if len(goal.get('points') or []) > 0:
        goals.append(goal)
        continue
      text=str(goal.get('name',''))+' '+str(goal.get('en',''))
      if pure_non_location.search(text) and not location_action.search(text):
        continue
      goals.append(goal)
    return goals


STOP_WORDS = set('the and for with from that this into then when where your their have were are was has had can any all one two task find item map pmc scav player players objective location room floor building area target'.split())
ROOM_CODE = re.compile(r'(?<![A-Za-z0-9])(?:west\s*\d{3}|east\s*\d{3}|north\s*\d{3}|south\s*\d{3}|ZB-\d{3}|RB-[A-Z0-9-]+|D-\d+|\d{3})(?![A-Za-z0-9])', re.I)
WORD = re.compile(r"(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9'-]{2,}(?![A-Za-z0-9])")


def goal_features(goal, maps, include_map_names=True):
    target=str(goal.get('name',''))+' '+str(goal.get('en',''))
    features=set(x.casefold().strip() for x in ROOM_CODE.findall(target))
    for word in WORD.findall(target):
      folded=word.casefold().strip("'-")
      if len(folded)>=3 and folded not in STOP_WORDS:
        features.add(folded)
    map_ids={point[0] for point in goal.get('points') or [] if isinstance(point,list) and point}
    for map_id in map_ids if include_map_names else []:
      map_name=(maps.get(map_id) or {}).get('en','')
      for word in WORD.findall(map_name):
        folded=word.casefold().strip("'-")
        if len(folded)>=3 and folded not in STOP_WORDS:
          features.add(folded)
    return features


def feature_matches(feature, corpus):
    if re.fullmatch(r'(?:west|east|north|south)\s*\d{3}|ZB-\d{3}|RB-[A-Z0-9-]+|D-\d+|\d{3}',feature,re.I):
      return bool(re.search(r'(?<![A-Za-z0-9])'+re.escape(feature)+r'(?![A-Za-z0-9])',corpus,re.I))
    return bool(re.search(r'(?<![A-Za-z0-9])'+re.escape(feature)+r'(?![A-Za-z0-9])',corpus,re.I))


def build_entries(tasks, candidates, info, maps=None):
    result=[]
    by_task={t['id']:t for t in tasks}
    maps=maps or {}
    for item in candidates:
      task=by_task.get(item['taskId'])
      if not task: continue
      goals=goal_candidates(task)
      images=[]
      for im in item.get('realSceneImages',[]):
        meta=info.get(normalize_filename(im['fileName']))
        if not meta or not meta.get('url'): continue
        row={'url':meta['url'],'caption':clean_caption(im.get('caption','') or im['fileName'])}
        row.update({k:meta[k] for k in ('width','height') if isinstance(meta.get(k),int) and meta[k]>0})
        images.append((row,im))
      if not images: continue
      if len(goals)==1:
        groups=[(goals[0],[row for row,_ in images])]
      elif len(goals)>1:
        assigned={g['id']:[] for g in goals}; leftover=[]
        goal_maps={g['id']:{p[0] for p in g.get('points') or [] if isinstance(p,list) and p} for g in goals}
        distinct_maps=set().union(*goal_maps.values())
        include_map_names=len(distinct_maps)>1
        features={g['id']:goal_features(g,maps,include_map_names) for g in goals}
        for row,raw in images:
          corpus=' '.join((raw.get('caption',''),raw.get('fileName',''),raw.get('context','')))
          hits=[g for g in goals if any(feature_matches(f,corpus) for f in features[g['id']])]
          if len(hits)==1: assigned[hits[0]['id']].append(row)
          else: leftover.append(row)
        groups=[(g,assigned[g['id']]) for g in goals if assigned[g['id']]]
        if leftover: groups.append((None,leftover))
      else:
        groups=[(None,[row for row,_ in images])]
      for idx,(goal,rows) in enumerate(groups,1):
        if not rows: continue
        slug=safe_stem((task.get('en') or 'task')+'-'+task['id']+'-'+(goal['id'] if goal else 'overview')+'-'+str(idx))
        entry={'id':'wiki-'+slug,'taskId':task['id'],'title':(goal.get('name') if goal else task['name'])+' \u5b9e\u666f\u53c2\u8003','summary':('\u76ee\u6807\u70b9\u4f4d\u5b9e\u666f\u53c2\u8003\uff1a'+goal.get('name','')) if goal else (task['name']+' \u4efb\u52a1\u5b9e\u666f\u53c2\u8003\u56fe\u7247\u3002'),'images':rows}
        if goal: entry['goalId']=goal['id']
        result.append(entry)
    return result


def scan(args):
    tasks = json.loads(args.tasks.read_text('utf-8-sig'))
    rows = list(tasks) if not args.only_with_points else [t for t in tasks if any(g.get('points') for g in t.get('goals',[]))]
    if args.task_id: rows=[t for t in rows if t['id'] in set(args.task_id)]
    if args.limit is not None: rows=rows[:args.limit]
    sess=requests.Session(); sess.headers['User-Agent']='TarkovGuideMetadataScanner/1.0 (public MediaWiki API; contact via project repository)'
    results={}; failed=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1,args.workers)) as pool:
      futures={pool.submit(load_wikitext,t,args.cache_dir,args.offline,sess,args.retries):t for t in rows}
      for future,task in futures.items():
        try: results[task['id']]=future.result()[0]
        except Exception as exc:
          if 'Cloudflare challenge' in str(exc):
            for f in futures: f.cancel()
            raise
          failed.append({'taskId':task['id'],'name':task['name'],'en':task.get('en',''),'error':str(exc)})
    candidates=[]; map_only=[]
    for task in rows:
      if task['id'] not in results: continue
      real,skipped=parse_images(results[task['id']])
      title=re.sub(r'\s*\[PVE ZONE\]\s*$','',task.get('en') or task['name'],flags=re.I)
      base={'taskId':task['id'],'name':task['name'],'en':task.get('en',''),'trader':task.get('trader',''),'maps':task.get('maps',[]),'wikiLink':BASE+quote(title.replace(' ','_'),safe="()'!,"),'goals':[{'goalId':g['id'],'name':g['name'],'en':g.get('en',''),'points':g.get('points',[])} for g in task.get('goals',[])]}
      if real: candidates.append({**base,'realSceneImages':[{'fileName':n,'caption':c,'context':ctx,'wikiFilePage':file_url(n)} for n,c,ctx in real],'skippedMapImages':skipped})
      else: map_only.append({**base,'skippedMapImages':skipped})
    names=[im['fileName'] for t in candidates for im in t['realSceneImages']]
    info=imageinfo_lookup(names,args.cache_dir/'imageinfo.json',args.offline,args.workers,args.retries) if args.write_index else {}
    invalid=sum(not info.get(normalize_filename(n)) for n in names) if args.write_index else 0
    maps_data=json.loads(Path('web/maps.json').read_text('utf-8')) if args.write_index else {}
    entries=build_entries(tasks,candidates,info,maps_data) if args.write_index else []
    if args.write_index:
      payload={'format':1,'updatedAt':'2026-12-25','entries':entries}
      args.write_index.parent.mkdir(parents=True,exist_ok=True); args.write_index.write_text(json.dumps(payload,ensure_ascii=False,indent=2)+'\n','utf-8')
    summary={'totalTasksWithPoints':sum(any(g.get('points') for g in t.get('goals',[])) for t in rows),'totalTasks':len(rows),'tasksWithRealPhotos':len(candidates),'mapOnlyOrNoPhotoTasks':len(map_only),'totalRealSceneImages':len(names),'invalidImageinfo':invalid,'indexEntries':len(entries),'tier2GoalEntries':sum(bool(e.get('goalId')) for e in entries),'tier4TaskEntries':sum(not e.get('goalId') for e in entries),'indexImages':sum(len(e['images']) for e in entries),'failedTasks':len(failed)}
    output={'summary':summary,'candidates':candidates,'mapOnlyTasks':map_only,'failed':failed}
    args.out_json.parent.mkdir(parents=True,exist_ok=True); args.out_json.write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n','utf-8')
    print(json.dumps(summary,ensure_ascii=False))

def normalize_filename(value):
    value = re.sub(r'^(?:File|Image):', '', Path(value).name, flags=re.I)
    return re.sub(r'[\s_]+',' ',value).casefold().strip()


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
    s=sub.add_parser('scan'); s.add_argument('--tasks',type=Path,default=Path('web/tasks.json')); s.add_argument('--cache-dir',type=Path,default=Path('.work/wiki-cache')); s.add_argument('--out-json',type=Path,default=Path('.work/wiki-guide-candidates.json')); s.add_argument('--out-md',type=Path,default=Path('.work/wiki-guide-checklist.md')); s.add_argument('--task-id',action='append'); s.add_argument('--limit',type=int); s.add_argument('--workers',type=int,default=4); s.add_argument('--retries',type=int,default=2); s.add_argument('--offline',action='store_true'); s.add_argument('--only-with-points',action='store_true'); s.add_argument('--write-index',type=Path)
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
