"""Cache small item previews. Extra reference images load only on opening those tools."""
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path

import requests

tasks = json.loads(Path('web/tasks.json').read_text('utf8'))
ids = sorted({g['supply']['ids'][0] for t in tasks for g in t['goals']
              if 'supply' in g and len(g['supply']['ids']) == 1})
cache = Path('.work/items')
cache.mkdir(exist_ok=True, parents=True)

def preview(item):
    path = cache / (item + '.webp')
    if not path.exists():
        try:
            r = requests.get(f'https://assets.tarkov.dev/{item}-icon.webp',timeout=12)
            if r.status_code == 404:
                # A few new items only have an inventory grid image.
                r = requests.get(f'https://assets.tarkov.dev/{item}-grid-image.webp', timeout=12)
            r.raise_for_status()
            if r.content[8:12] != b'WEBP':
                return None
            path.write_bytes(r.content)
        except requests.RequestException:
            return None
    return b64encode(path.read_bytes()).decode('ascii')

def bundle(filename, keys):
    target = Path('web') / filename
    existing = json.loads(target.read_text('utf8')) if target.exists() else {}
    keys = sorted(keys)
    images = {key: existing[key] for key in keys if existing.get(key)}
    pending = [key for key in keys if key not in images]
    with ThreadPoolExecutor(4) as pool:
        images.update({item: url for item, url in zip(pending, pool.map(preview, pending)) if url})
    print(f'{filename}: {len(images)} of {len(keys)} previews')
    target.write_text(json.dumps(images, sort_keys=True, separators=(',', ':')), 'utf8')
    return images


base = bundle('previews.json', ids)
data = json.loads(Path('web/reference.json').read_text('utf8'))
extra = set(data['ammo']) | set(data['armor'])
extra.update(m['id'] for s in data['stations'].values() for level in s['levels'] for m in level['materials'])
extra.update(k for k, item in data['items'].items() if item['group'] in ('交换用物品', '医疗物品', '饮食'))
bundle('reference-previews.json', extra - set(base))
