"""Optional data update for maintainers. No game files or player data are used."""
import json
import argparse
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import requests

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--reference', action='store_true', help='Only update item, equipment and hideout sources')
args = parser.parse_args()
folder = Path('.work')
folder.mkdir(exist_ok=True)


def download(url, target):
    response = requests.get(url, timeout=60)
    response.raise_for_status()
    if target.endswith('.json'):
        json.loads(response.content)
    temp = folder / (target + '.part')
    temp.write_bytes(response.content)
    temp.replace(folder / target)


sources = ['items', 'items_zh', 'items_en', 'traders', 'traders_en', 'traders_zh',
           'hideout', 'hideout_zh', 'hideout_en']
if not args.reference:
    sources += ['maps', 'maps_zh', 'maps_en', 'tasks', 'tasks_zh', 'tasks_en']
    download('https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json', 'geo.json')
with ThreadPoolExecutor(5) as pool:
    jobs = [pool.submit(download, 'https://json.tarkov.dev/pve/' + f, f + '.json') for f in sources]
    if not args.reference:
        for m in json.loads((folder / 'geo.json').read_text('utf8')):
            g = m['maps'][0]
            if g.get('svgPath'):
                jobs.append(pool.submit(download, g['svgPath'], m['normalizedName'] + '.svg'))
    for job in jobs:
        job.result()
