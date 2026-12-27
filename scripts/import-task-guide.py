"""将本地截图压缩为 WebP 并更新任务攻略索引。

--batch 接受数组或 {"entries": [...]}。每项使用索引字段（taskId、goalId、
heightTolerance 等），另加 input（相对批量文件的路径或路径数组）、captions 和 slug。
"""
import argparse
from datetime import date
from io import BytesIO
import json
import math
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from PIL import Image, ImageOps

WEB = Path(__file__).resolve().parents[1] / 'web'
ID = re.compile('[a-fA-F0-9]{24}')
SLUG = re.compile('[a-z0-9][a-z0-9_-]*')
LOCAL_IMAGE = re.compile(r'(?:[a-z0-9][a-z0-9_-]*/)?[a-z0-9][a-z0-9_-]*\.webp')


def load(path):
    return json.loads(path.read_text('utf-8-sig'))


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = NamedTemporaryFile(dir=path.parent, delete=False)
    name = Path(temp.name)
    try:
        with temp:
            temp.write(data)
        name.replace(path)
    finally:
        name.unlink(missing_ok=True)


def encode(path, args):
    if path.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.bmp', '.webp'}:
        raise ValueError(f'不支持的图片格式：{path}')
    with Image.open(path, formats=['PNG', 'JPEG', 'BMP', 'WEBP']) as source:
        image = ImageOps.exif_transpose(source)
        alpha = image.has_transparency_data
        image = image.convert('RGBA' if alpha else 'RGB')
        image.info.clear()
        image.thumbnail((args.max_width, args.max_height), Image.Resampling.LANCZOS)
    quality = args.quality
    while True:
        output = BytesIO()
        image.save(output, 'WEBP', quality=quality)
        if output.tell() <= args.max_kb * 1024 or quality == 45:
            return output.getvalue(), image.size, quality
        quality = max(45, quality - 5)


def string(value, field, pattern=None):
    if not isinstance(value, str) or not value.strip() or (pattern and not pattern.fullmatch(value)):
        raise ValueError(f'{field} 缺失或无效：{value!r}')
    return value


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def make_entry(config, tasks, maps):
    entry = {key: string(config.get(key), key, pattern) for key, pattern in
             [('id', SLUG), ('taskId', ID), ('title', None), ('summary', None)]}
    task = tasks.get(entry['taskId'])
    if not task:
        raise ValueError(f"taskId 不存在：{entry['taskId']}")
    if 'goalId' in config:
        goal = string(config['goalId'], 'goalId', ID)
        if not any(g['id'] == goal for g in task['goals']):
            raise ValueError(f'goalId 不属于该任务：{goal}')
        entry['goalId'] = goal
    if 'map' in config:
        key = string(config['map'], 'map', SLUG)
        if key not in maps:
            raise ValueError(f'map 不存在：{key}')
        entry['map'] = key
    if 'anchor' in config:
        if 'map' not in entry:
            raise ValueError('提供 anchor 时必须指定 map')
        anchor = config['anchor']
        if isinstance(anchor, str):
            anchor = [float(v) for v in anchor.split(',')]
        if not isinstance(anchor, list) or len(anchor) not in (2, 3) or not all(map(finite, anchor)):
            raise ValueError('anchor 必须为 x,z 或 x,z,y 三维有限坐标')
        entry['anchor'] = anchor
    for key in ('radius', 'heightTolerance'):
        if key in config:
            if not finite(config[key]) or config[key] < 0:
                raise ValueError(f'{key} 必须为非负有限数')
            entry[key] = config[key]
    for key in ('floorHint', 'tips'):
        if key in config:
            entry[key] = string(config[key], key)
    entry['images'] = []
    return entry


def configurations(args):
    if args.batch:
        batch = load(args.batch)
        rows = batch.get('entries') if isinstance(batch, dict) else batch
        if not isinstance(rows, list) or not rows or not all(isinstance(row, dict) for row in rows):
            raise ValueError('批量配置必须是非空对象数组')
        return rows, args.batch.parent
    return [{k: v for k, v in vars(args).items() if v is not None}], Path.cwd()


def index_images(rows):
    entries, owners = {}, {}
    for i, row in enumerate(rows):
        if not isinstance(row, dict):
            raise ValueError(f'entries[{i}] 必须为对象')
        entry_id = string(row.get('id'), f'entries[{i}].id', SLUG)
        if entry_id in entries:
            raise ValueError(f'现有索引存在重复 id：{entry_id}')
        entries[entry_id] = row
        if not isinstance(row.get('images'), list) or not row['images']:
            raise ValueError(f'{entry_id} 的 images 必须是非空数组')
        for j, image in enumerate(row['images']):
            label = f'{entry_id} images[{j}]'
            if not isinstance(image, dict) or not ('src' in image or 'url' in image):
                raise ValueError(f'{label} 缺少 src 或 url')
            if 'src' in image:
                src = string(image['src'], f'{label}.src', LOCAL_IMAGE)
                owners.setdefault(src, set()).add(entry_id)
            if 'url' in image:
                url = string(image['url'], f'{label}.url')
                try:
                    parts = urlsplit(url)
                except ValueError:
                    raise ValueError(f'{label}.url 无效') from None
                if (re.search(r'[\x00-\x1f\x7f-\x9f\\]', url) or not url.lower().startswith('https://')
                        or parts.netloc.lower() != 'static.wikia.nocookie.net' or len(parts.path) <= 1):
                    raise ValueError(f'{label}.url 不在允许范围内')
    return entries, owners


def preserve_remote_images(entry, previous):
    remote = [image for image in previous['images'] if image.get('url')]
    if not remote:
        return
    if any(entry.get(key) != previous.get(key) for key in ('taskId', 'goalId')):
        raise ValueError(f"{entry['id']} 的在线图片属于其他任务或目标，请更换 id")
    # Local imports replace local images. Keep the remote gallery, including
    # an existing fallback URL when updating an image at the same path.
    local = {image['src']: image for image in entry['images']}
    for image in remote:
        target = local.get(image.get('src'))
        if target is not None and 'url' not in target:
            target['url'] = image['url']
        else:
            # The previous local export was withdrawn. Keep its remote
            # reference and caption without re-enabling it offline.
            entry['images'].append({key: value for key, value in image.items() if key != 'src'})


def image_path(directory, src):
    root = directory.resolve()
    target = root / src
    if not LOCAL_IMAGE.fullmatch(src) or target.resolve() != target or (target.exists() and not target.is_file()):
        raise ValueError(f'图片路径越界：{src}')
    return target


def run(args):
    tasks = {task['id']: task for task in load(args.tasks)}
    maps = load(args.maps)
    index = args.out_dir / 'index.json'
    manifest = load(index) if index.exists() else {'format': 1, 'entries': []}
    if not isinstance(manifest, dict) or manifest.get('format') != 1 or not isinstance(manifest.get('entries'), list):
        raise ValueError(f'{index} 索引格式无效')
    entries, owners = index_images(manifest['entries'])

    configs, base = configurations(args)
    pending, stats, seen = {}, [], set()
    for config in configs:
        entry = make_entry(config, tasks, maps)
        entry_id = entry['id']
        if entry_id in seen:
            raise ValueError(f'批量配置中 id 重复：{entry_id}')
        seen.add(entry_id)
        slug = string(config.get('slug', entry_id), 'slug', SLUG)
        inputs = config.get('input', config.get('inputs'))
        if isinstance(inputs, str):
            inputs = [inputs]
        if not isinstance(inputs, list) or not inputs:
            raise ValueError(f'{entry_id} 缺少 input 图片')
        captions = config.get('captions', config.get('caption', []))
        if isinstance(captions, str):
            captions = [captions]
        if not isinstance(captions, list) or len(captions) > len(inputs) or not all(isinstance(c, str) for c in captions):
            raise ValueError(f'{entry_id} 的 caption 必须是与图片对应的字符串')
        prefix = entry['map'] + '/' if 'map' in entry else ''
        for i, filename in enumerate(inputs):
            path = base / string(filename, 'input')
            src = f'{prefix}{slug}-{i+1:02d}.webp'
            if src in pending or owners.get(src, set()) - {entry_id}:
                raise ValueError(f'图片路径已被其他条目占用，请更换 slug：{src}')
            image_path(args.out_dir, src)
            data, (width, height), quality = encode(path, args)
            pending[src] = data
            caption = captions[i] if i < len(captions) else ''
            entry['images'].append(dict(src=src, caption=caption, width=width, height=height))
            stats.append(dict(src=src, width=width, height=height, quality=quality, inputBytes=path.stat().st_size,
                              outputBytes=len(data), overLimit=len(data) > args.max_kb * 1024))
        if entry_id in entries:
            preserve_remote_images(entry, entries[entry_id])
        entries[entry_id] = entry

    # Only retire numbered exports previously registered in this index. Never
    # sweep a folder: another entry or a local author may still own its files.
    referenced = {image['src'] for entry in entries.values() for image in entry['images'] if 'src' in image}
    obsolete = sorted(src for src in owners.keys() - referenced if re.search(r'-[0-9]{2,}\.webp$', src))
    for src in obsolete:
        image_path(args.out_dir, src)
    manifest.update(updatedAt=date.today().isoformat(), entries=list(entries.values()))
    if not args.dry_run:
        for src, data in pending.items():
            atomic_write(image_path(args.out_dir, src), data)
        atomic_write(index, (json.dumps(manifest, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode())
        for src in obsolete:
            image_path(args.out_dir, src).unlink(missing_ok=True)
    totals = {key: sum(row[key] for row in stats) for key in ('inputBytes', 'outputBytes')}
    if args.json:
        print(json.dumps(dict(dryRun=args.dry_run, entries=len(seen), images=stats, obsolete=obsolete, **totals)))
    else:
        for row in stats:
            print('{src}  {width}×{height}  质量 {quality}  {inputBytes} → {outputBytes} 字节'.format(**row),
                  '已到质量下限，仍超出体积目标' if row['overLimit'] else '')
        for src in obsolete:
            print('将清理' if args.dry_run else '已清理', src)
        print('试算（未写入）' if args.dry_run else '导入完成',
              f"{len(seen)} 条，{len(stats)} 张，共 {totals['inputBytes']} → {totals['outputBytes']} 字节")


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--batch', type=Path)
    source.add_argument('--input', action='extend', nargs='+')
    parser.add_argument('--caption', dest='captions', action='append')
    for field in ('id', 'slug', 'map', 'title', 'summary', 'anchor', 'tips'):
        parser.add_argument('--' + field)
    parser.add_argument('--task-id', dest='taskId')
    parser.add_argument('--goal-id', dest='goalId')
    parser.add_argument('--floor-hint', dest='floorHint')
    parser.add_argument('--radius', type=float)
    parser.add_argument('--height-tolerance', dest='heightTolerance', type=float)
    parser.add_argument('--max-width', type=int, default=1280)
    parser.add_argument('--max-height', type=int, default=720)
    parser.add_argument('--quality', type=int, default=80)
    parser.add_argument('--max-kb', type=int, default=300)
    parser.add_argument('--out-dir', type=Path, default=WEB / 'task-guides')
    parser.add_argument('--tasks', type=Path, default=WEB / 'tasks.json')
    parser.add_argument('--maps', type=Path, default=WEB / 'maps.json')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--json', action='store_true')
    # argparse interprets a negative first coordinate in "-10,2" as an option.
    argv = sys.argv[1:]
    if '--anchor' in argv:
        i = argv.index('--anchor')
        if i + 1 < len(argv) and ',' in argv[i+1]:
            argv[i:i+2] = ['--anchor=' + argv[i+1]]
    args = parser.parse_args(argv)
    if min(args.max_width, args.max_height, args.max_kb) <= 0 or not 45 <= args.quality <= 100:
        parser.error('尺寸和体积上限必须为正整数，质量范围为 45 到 100')
    try:
        run(args)
    except (OSError, ValueError, KeyError, TypeError, OverflowError, Image.DecompressionBombError) as error:
        parser.error(str(error))
