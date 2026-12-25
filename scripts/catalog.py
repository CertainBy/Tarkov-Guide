"""Build offline Chinese PvE reference data. Run after scripts/fetch.py."""
from pathlib import Path
import argparse
import json
import os
import re
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
mode = parser.add_mutually_exclusive_group()
mode.add_argument('--maps-only', action='store_true', help='Only rebuild web/maps.json using the bundled SVGs')
mode.add_argument('--tasks-only', action='store_true', help='Only rebuild web/tasks.json and web/items.json')
args = parser.parse_args()
cache = Path(os.environ.get('TARKOV_WORK_DIR') or '.work')
web = Path('web')
def read(name):
    return json.loads((cache / (name + '.json')).read_text('utf-8'))
def db(name):
    return read(name)['data']
def dump(name, obj):
    (web / (name + '.json')).write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), 'utf-8')
def loc(name):
    zh, en = db(name+'_zh'), db(name+'_en')
    return lambda code: zh.get(code) or en.get(code) or code
def point(o):
    return [round(o[k],2) for k in ('x','z')]

deck_ids = {
    'Helipad': 'helipad', 'Bridge Roof': 'deck15', 'Bridge': 'deck14',
    'Stairs (blocked)': 'deck13', "Officers' Deck": 'deck12',
    'Accommodation (upper)': 'deck11', 'Accommodation (mid)': 'deck10',
    'Accommodation (lower)': 'deck09', 'Gym/Canteen': 'deck08',
    'Infirmary': 'deck06', 'Storage/Security': 'deck05', 'Fuel Pumps': 'deck04',
    'Fuel Pumps (lower)': 'deck03', 'Engine Room (upper)': 'deck02',
    'Engine Room': 'deck01', 'Control Room': 'deck00',
}
tile_layers = {
    'the-lab': {'Second Level': 'lab-2', 'Technical': 'lab-b'},
    'icebreaker': deck_ids,
}

def floor_extents(key, g, info):
    result = []
    for source in g.get('layers', []):
        layer = tile_layers[key][source['name']] if key in tile_layers else source.get('svgLayer')
        if layer not in info['layers']:
            continue
        for extent in source['extents']:
            entry = {'layer': layer, 'height': extent['height']}
            if extent.get('bounds'):
                # A source rectangle can end with a label after the two world-space corners.
                entry['bounds'] = [rect[:2] for rect in extent['bounds']]
            result.append(entry)
    ground = 'lab' if key == 'the-lab' else info.get('ground')
    if ground and g.get('heightRange'):
        result.append({'layer': ground, 'height': g['heightRange']})
    return result

ms = db('maps')['maps']
base = {'night-factory':'factory','ground-zero-21':'ground-zero','ground-zero-tutorial':'ground-zero','the-lab-dark':'the-lab'}
maps = {k:base.get(v['normalizedName'],v['normalizedName']) for k,v in ms.items()}
if not args.tasks_only:
    geo = {a['normalizedName']:a['maps'][0] for a in read('geo')}
    label, en = loc('maps'), db('maps_en')
condition = {
 'D-2':'在地下指挥区拉电闸，再走雷达站方向的长通道，到大门旁按按钮等门打开。',
 'Sewer Manhole':'不能装备背包。先转移贵重物品，检查背包栏为空。',
 'Hole in the Fence':'不能装备背包。找围栏破洞和后方的废车。',
 'Ventilation Shaft':'地下技术层，不能装备背包。找到风道口后进入判定区。',
 'Gate 0':'在地面层找数字 0 的大门，再打开内门走到底。通常无需钥匙。','Cellars':'从叉车区下楼，需工厂出口钥匙或已开门。',
 'Gate 3':'进大号数字 3 的门，穿过蓝色箱子区域，再开一道门到最里面。',
 'Courtyard Gate':'从办公室楼底层窗户出去，继续到院门。附近还有转移提示，不要误触。',
 'Stylobate Building Elevator':'进入 Beluga 餐厅，在三楼吧台后方找到通向电梯的门。',
 'Nakatani Basement Stairs':'进入 Nakatani 临街门面，绕过铁丝网沿楼梯下到底。必须出现在本局清单里。',
 'Emercom Checkpoint':'中心区从救护车旁走到白色医疗帐篷附近，等待倒计时。',
 'Med Tent Gate':'医疗帐篷后方，需工厂出口钥匙或已开门。',
 'Bunker Hermetic Door':'白兵楼一带的小屋拉闸后，趁警报响着赶到火车站旁的地堡。',
 'Armored Train':'等列车进站，登车并留在车上直到发车。别把进站汽笛当成撤离成功。',
 'Old Gas Station':'确认绿色烟雾，再进入加油站主楼下楼到底。','ZB-014':'看绿烟并准备 ZB-014 钥匙，进入地堡后开栅栏门。',
 'ZB-016':'先看绿色烟雾，再下地堡。','ZB-1013':'在 4 号仓库拉闸，带工厂出口钥匙到堡垒地下开门。',
 'Saferoom Exfil':'发电站送电，到商场二层汉堡店男厕使用 #11SR，再去地下停车场安全屋关门。',
 'Parking Gate':'在二楼停车场控制间启动开关，回停车场等铁门开启。注意广播后的敌人。',
 'Hangar Gate':'到机库控制室按开关，回到底层等大门开启。注意广播后的敌人。',
 'Sewage Conduit':'地下技术层按下排水开关，等水位下降后走到管道内。',
 'Pier Boat':'先确认本局开放，再走到码头尽头的船旁。不要只凭船在不在来判断。',
 'Courtyard':'沿巷子看绿色烟雾，确认开放再进院内楼梯间。',
 'The Way Up':'等待开放警报，通常在开局约 15 分钟后，再进入上行楼梯。',
 "Ariadne's Path":'本局找到阿里阿德涅符号钥匙，在出口门前消耗并停留在狭小判定区。',
 'Helicopter':'按剧情推进到停机坪，清场后向上打绿色信号弹，备好 2,400 欧元，以交互提示为准。',
 'Railroad to Reserve':'按本局清单确认铁路口开放及条件。别沿铁道继续走出界。',
 'Cliff Descent':'准备红叛军冰镐和伞绳，脱下防弹衣，装甲胸挂通常可用。',
 'Mountain Pass':'准备红叛军冰镐和伞绳，脱下防弹衣，装甲胸挂通常可用。',
 'Climber\'s Trail':'先核对本局攀爬条件，准备冰镐、伞绳并卸下防弹衣。',
 'Rock Passage':'先确认本局清单和现场开放提示，注意同一山口有多种条件。',
 'CCP Temporary':'确认本局开放及现场提示，切勿越过边界。'
}
def requirement(e):
    name=en.get(e['name'],e['name'])
    item=e.get('transferItem')
    if name in ('Helicopter',"Ariadne's Path"): return condition[name]
    if item:
        if item['count']>1:return f"载具须在场。基础费用约 {item['count']:,} 卢布，按现场报价付款，倒计时结束前回到车旁。"
        return '秘密撤离。需在本局拾取对应暗号纸条并确认出口解锁。'
    if 'co-op' in name.lower():return '需 PMC 和友好 Scav 一同到场。单人 PvE 请优先换普通出口。'
    if 'flare' in name.lower():return '进入信号区，看到提示后向上空发射绿色信号弹，等几秒再前进，切勿提前越界。'
    if name in condition:return condition[name]
    if 'Elevator' in name:return '先给对应电梯送电，再叫梯，开门后进轿厢按下撤离按钮。'
    return condition.get(name,'以本局撤离清单为准。进入范围后停留到绿色倒计时归零。')
catalog = json.loads((web / 'maps.json').read_text('utf-8')) if args.tasks_only else {}
for id,m in (() if args.tasks_only else ms.items()):
    k=m['normalizedName']
    if k in base:continue
    g=geo[k]
    ext=[]
    for e in m['extracts']:
        # Sandbox sometimes contains spurious cross-map records. Compare Sandbox_high.
        if k=='ground-zero' and e['name'] not in {j['name'] for j in ms['65b8d6f5cdde2479cb2a3125']['extracts']}:continue
        note=requirement(e)
        if k=='interchange' and en.get(e['name'])=='Emercom Checkpoint':
            note='从 OLI 后场的卸货坡道走向公路尽头，在卡车和帐篷附近等倒计时。'
        ext.append(dict(name=label(e['name']),en=en.get(e['name'],e['name']),side=e['faction'],at=point(e['position']),note=note))
    # Exclude the Labyrinth's below-floor volume. Projecting it onto the maze masks the playable level.
    hazards=[[h['hazardType'],[point(p) for p in h.get('outline',[])]] for h in m['hazards'] if h.get('outline') and not (k=='the-labyrinth' and h.get('top',0)<0)]
    info=dict(name=label(m['name']),en=en[m['name']],time=m['raidDuration'],exits=ext,hazards=hazards,
              switches=[[label(s['name']),point(s['position'])] for s in m['switches']],
              bounds=g.get('svgBounds',g['bounds']),rotation=g['coordinateRotation'],north=m.get('coordinateToCardinalRotation',180))
    if 'svgPath' in g:
        svg_dir = web / 'maps' if args.maps_only else cache
        svg=(svg_dir / (k+'.svg')).read_text('utf-8')
        if re.search(r'<script|<foreignObject|onload=|href="https?:',svg,re.I):raise ValueError(k)
        if not args.maps_only:
            (web/'maps'/(k+'.svg')).write_text(svg,'utf-8')
        info['ground']=g['svgLayer']
        info['layers']=[a['svgLayer'] for a in g.get('layers',[]) if a.get('svgLayer') and f'id="{a["svgLayer"]}"' in svg]
    else:
        info['layers']={'the-lab':['lab','lab-b','lab-2'],'the-labyrinth':['maze'],'icebreaker':list(deck_ids.values())}[k]
    if len(info['layers']) + bool(info.get('ground')) > 1:
        info['floorExtents'] = floor_extents(k, g, info)
    catalog[k]=info
if not args.tasks_only:
    dump('maps',catalog)
if args.maps_only:
    raise SystemExit(0)

quest, tdb, tr, trNames = loc('tasks'), db('tasks')['tasks'],db('traders'),db('traders_en')
read_zh, read_en = db('tasks_zh'), db('tasks_en')
item_zh, item_en = db('items_zh'), db('items_en')
items={}

# Use Electron's URL policy and WHATWG parser for the entire batch in one Node call.
links = [t.get('wikiLink') for t in tdb.values()]
valid_links = json.loads(subprocess.run(
    ['node', '--input-type=module', '-e', """
        import { readFileSync } from 'node:fs'
        import { isAllowedExternalUrl } from './src/protocol-assets.mjs'
        console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(isAllowedExternalUrl)))
    """], input=json.dumps(links), encoding='utf-8', stdout=subprocess.PIPE, check=True
).stdout)

def needed_keys(task):
    groups = []
    source = task.get('neededKeys')
    for group in source if isinstance(source, list) else []:
        if not isinstance(group, dict) or not isinstance(group.get('keys'), list):
            continue
        keys = list(dict.fromkeys(code for code in group['keys']
                                  if isinstance(code, str) and re.fullmatch('[0-9a-fA-F]{24}', code)))
        if keys:
            key = maps.get(group['map']) if isinstance(group.get('map'), str) else None
            groups.append(dict(map=key if key in catalog else '', keys=keys))
    return groups

def requirement_items(o):
    kind=o['type']
    groups={'giveItem':'give','giveQuestItem':'give','buildWeapon':'give',
            'plantItem':'plant','plantQuestItem':'plant','mark':'plant'}
    # A "find" objective is evidence for the same hand-in, never another unit to reserve.
    if kind not in groups:
        return None
    ids=o.get('items') or [o.get('questItem') or o.get('markerItem') or o.get('item')]
    for code in ids:
        name=code+' Name'
        short=code+' ShortName'
        english=item_en.get(name) or read_en.get(name)
        items[code]={'name':item_zh.get(name) or (quest(name) if name in read_en else english),
                     'en':english,'short':item_zh.get(short) or item_en.get(short) or ''}
    flags=[]
    if o.get('foundInRaid'): flags.append('战局中找到')
    if kind.endswith('QuestItem'): flags.append('任务专用')
    if kind=='buildWeapon': flags.append('按要求改装')
    if kind=='mark': flags.append('标记')
    if o.get('dogTagLevel'): flags.append(f"狗牌 ≥ {o['dogTagLevel']} 级")
    if o.get('minDurability'): flags.append(f"耐久 ≥ {o['minDurability']}%")
    if o.get('maxDurability',100)<100: flags.append(f"耐久 ≤ {o['maxDurability']}%")
    if o.get('optional'): flags.append('可选')
    return dict(group=groups[kind],ids=sorted(set(ids)),flags=flags)
out=[]
for (id,t), valid_link in zip(tdb.items(), valid_links, strict=True):
    obj=[]
    areas={maps.get(t.get('map'))}
    for o in t['objectives']:
        p=[]
        for z in o.get('zones',[]):
            k=maps.get(z.get('map'))
            if k and z.get('position'):
                v=[k,*point(z['position']),round(z['position']['y'],1)]
                if v not in p:p.append(v)
                areas.add(k)
        areas.update(maps.get(m) for m in o.get('maps',[]))
        desc=quest(o['description'])
        if desc==o['description']:desc='请核对游戏内目标 · '+o['type']
        obj.append(dict(id=o['id'],name=desc,n=o.get('count') or 1,optional=o.get('optional',False),points=p))
        requirement_data=requirement_items(o)
        if requirement_data: obj[-1]['supply']=requirement_data
    out.append(dict(id=id,name=quest(t['name']),en=read_en.get(t['name'],t['normalizedName']),
        trader=trNames.get(tr.get(t['trader'],{}).get('name'),'其他'),level=t.get('minPlayerLevel',1),
        maps=sorted(areas-{None}),goals=obj,needs=[a['task'] for a in t['taskRequirements'] if a.get('status')==['complete']]))
    if valid_link:
        out[-1]['wikiLink'] = t['wikiLink']
    if groups := needed_keys(t):
        out[-1]['neededKeys'] = groups

# Keys can also be supplies. Apply the key translation order after collecting all supplies.
for task in out:
    for group in task.get('neededKeys', []):
        for code in group['keys']:
            name, short = code + ' Name', code + ' ShortName'
            english = item_en.get(name) or read_en.get(name)
            items[code] = dict(name=item_zh.get(name) or read_zh.get(name) or english, en=english,
                               short=item_zh.get(short) or read_zh.get(short) or item_en.get(short) or read_en.get(short) or '')
dump('tasks',out)
dump('items',items)
if not args.tasks_only:
    subprocess.run(['node', 'scripts/reference.mjs'], check=True)
