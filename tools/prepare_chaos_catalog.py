"""Prepare an offline Chaos library from retail team definitions and validated constructors.

Run after prepare_astartes_geometry.py has produced the native cc_ch_constructor_*
canonical models. The output folder is a Forge DataRoot, independent of the game.
"""
import argparse
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace

from prepare_catalog import CLASSES, GEOM, MAIN, SHARED, build_registry, game_build, read_raw, resolve_class
from prepare_astartes_library import compact, digest, portable, read

DIRECTORY = 'assets/customization/chaos-v1'
PROOFS = ('transformValidation', 'restSkinValidation', 'weightPackingValidation', 'skinProfileWeldValidation')


def prepare(game, inventories, data_root):
    archive = game / 'client_pc/root/paks/client/default/default_other.pak'
    provenance = []
    with zipfile.ZipFile(archive) as source:
        definitions = {key: read_raw(source, key, provenance) for key in (MAIN, GEOM, SHARED)}
        bindings = []
        for role in CLASSES:
            path = 'ssl/characters/player/marine/outfits/{0}/pc_marine_pvp_{0}_chaos_client.cls'.format(role.lower())
            properties = read_raw(source, path, provenance).get('properties', {})
            info = properties.get('prop_geom_customizer_character', {}).get('characterInfo', {})
            bindings.append({**info, 'template': properties.get('geom', {}).get('nameTpl'), 'path': path})
    version = game_build(game)
    registry, _ = build_registry(definitions, bindings, version, team='CHAOS')
    classes = []
    assets = []
    for frame in registry['classes']:
        if not frame['available']:
            continue
        tpl = frame['tpl']
        records = [folder / (tpl + '.json') for folder in inventories if (folder / (tpl + '.json')).is_file()]
        if len(records) != 1:
            raise ValueError('Expected one validated constructor for ' + tpl)
        record = records[0]
        source = record.with_suffix('.glb')
        meta = read(record)
        if any(meta.get(proof) != 'passed' for proof in PROOFS) or digest(source) != meta['publishedSha256']:
            raise ValueError('Unverified native constructor ' + tpl)
        resolve_class(frame, {**meta, 'file': str(source)}, record)
        selected = set()
        for slot in frame['slots']:
            for option in slot['options']:
                option['sourceTeam'] = 'CHAOS'
                selected.update(option['resolvedObjectIds'])
                selected.update(option['dependentDecalObjectIds'])
                if frame['initialSelection'].get(slot['id']) == option['id'] and option['meshes'] and not option['resolvedObjectIds']:
                    raise ValueError(f"Missing starting geometry on {tpl}/{slot['id']}: {option['id']}")
        relative = DIRECTORY + '/' + tpl + '.glb'
        model = SimpleNamespace(file=source, meta=meta, records=meta['meshes'], descriptor=lambda: {'glb': relative})
        compact(model, data_root / relative, selected)
        frame['id'] = 'CHAOS_' + frame['id']
        frame.update(inventorySource=relative[:-4] + '.json', geometrySource=relative)
        classes.append(portable(frame))
        item = {proof: meta[proof] for proof in PROOFS}
        item.update(asset=tpl, raw=relative, metadata=relative[:-4] + '.json',
                    glbSha256=digest(data_root / relative), metadataSha256=digest((data_root / relative).with_suffix('.json')))
        assets.append(item)
        print(frame['id'], len(selected), 'source objects', flush=True)
    if not classes:
        raise ValueError('Empty retail Chaos armour catalogue')
    output = data_root / DIRECTORY / 'catalog.json'
    out = {'schema':'iron-hands-forge-chaos-v1', 'version':1, 'gameBuild':version,
           'sourceTeam':'CHAOS', 'provenance':provenance, 'classes':classes, 'assets':assets}
    temporary = output.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(out, ensure_ascii=False, separators=(',',':'))+'\n', encoding='utf-8')
    temporary.replace(output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--game', type=Path, required=True)
    parser.add_argument('--inventory', type=Path, required=True, action='append')
    parser.add_argument('--data-root', type=Path, required=True)
    args = parser.parse_args()
    prepare(args.game, args.inventory, args.data_root)
