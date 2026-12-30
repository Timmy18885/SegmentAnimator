"""Builds assets/mypaint-brushes/ from a checkout of MyPaint's brush collection (https://github.com/mypaint/mypaint-brushes).

    python3 scripts/build-mypaint-brushes.py CHECKOUT      (needs Pillow; run it only to take a newer collection)

brushes.json holds every brush of the collection's order file, group by group, with only the settings that differ from
MyPaint's defaults; GROUP.webp holds a group's previews, CELL pixels each, COLUMNS a row, in the same order.
"""
import json
import pathlib
import re
import sys

from PIL import Image

CELL, COLUMNS = 128, 8
root = pathlib.Path(__file__).resolve().parent.parent
source, out = pathlib.Path(sys.argv[1]) / 'brushes', root / 'assets/mypaint-brushes'
defaults = {name: float(value) for name, value in re.findall(r'^\s+\w+ "(\w+)" (?:true|false) -?[\d.]+ (-?[\d.]+) ', (root / 'engine/crates/styk-drawing/src/mypaint/settings.rs').read_text(), re.M)}
assert len(defaults) == 65, len(defaults)


def compact(settings):
    result = {}
    for name, setting in settings.items():
        if name not in defaults:
            continue
        base = round(setting['base_value'], 6)
        inputs = {key: [[round(x, 6), round(y, 6)] for x, y in points] for key, points in setting['inputs'].items() if len(points) > 1}
        colour = name in ('color_h', 'color_s', 'color_v') and not settings.get('restore_color', {'base_value': 0})['base_value']
        # The pressure curve is this setting's default, so its absence has to be written down.
        if inputs or name == 'opaque_multiply' or base != defaults[name] and not colour:
            result[name] = {'base_value': base, 'inputs': inputs} if inputs else base
    return result


groups, group = [], None
for line in (source / 'order.conf').read_text().splitlines():
    if line.startswith('Group: '):
        group = {'id': line[7:].strip().lower().replace(' ', '-'), 'name': line[7:].strip(), 'brushes': []}
        groups.append(group)
    elif line.strip() and not line.startswith('#'):
        path = line.strip()
        data = json.loads((source / f'{path}.myb').read_text())
        assert data['version'] == 3, path
        group['brushes'].append({'id': path, 'name': path.split('/')[1].replace('#1', '').replace('_', ' ').strip(), 'settings': compact(data['settings'])})

groups = [group for group in groups if group['brushes']]
out.mkdir(parents=True, exist_ok=True)
for group in groups:
    count = len(group['brushes'])
    sheet = Image.new('RGB', (COLUMNS * CELL, -(-count // COLUMNS) * CELL), 'white')
    for i, brush in enumerate(group['brushes']):
        picture = Image.open(source / f"{brush['id']}_prev.png").convert('RGBA').resize((CELL, CELL), Image.LANCZOS)
        sheet.paste(picture, (i % COLUMNS * CELL, i // COLUMNS * CELL), picture)
    sheet.save(out / f"{group['id']}.webp", quality=82, method=6)
(out / 'brushes.json').write_text(json.dumps({'cell': CELL, 'columns': COLUMNS, 'groups': groups}, separators=(',', ':'), ensure_ascii=False) + '\n')
print({group['id']: len(group['brushes']) for group in groups})
