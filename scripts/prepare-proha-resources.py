"""Install reviewed Proha GLBs into an offline Forge data staging directory."""
import argparse
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import zipfile

DIRECTORY = 'assets/customization/proha-v1'
NAMES = {
    'TH01': 'Proha Helmet 2', 'TH02': 'Proha Helmet 5', 'TH03': 'Iron Hands Helmet 1',
    'TH04': 'MoS Bionic Head', 'TH05': 'Tech Helmet with Optics and Targeter',
    'TP01': 'Iron Hands Cogtooth Pauldron', 'TP02': 'Iron Hands Shoulder Pad 5',
    'TP03': 'Martapunkgirl Pauldron 6', 'TP04': 'Martapunkgirl Pauldron 7',
    'TP05': 'Set 3 Pauldron 5', 'TB01': 'Iron Hands Power Pack 2',
    'ZH01': 'Terminator Helmet B', 'ZH02': 'Gorgon Augmented Helmet 2',
    'ZH03': 'Gorgon Augmented Helmet 4', 'ZH04': 'Dual Optic Tri-Lens Helmet',
    'ZH05': 'Raukaan Optic Helmet', 'ZH06': 'Tri-Optic Helmet I',
    'ZP01': 'Clan R Trimmed', 'ZP02': 'Clan R', 'ZP03': 'Iron Destroyer Shoulder Plate 2',
    'ZP04': 'Iron Hands Trimmed Pauldron', 'ZP05': 'Iron Hands Plain Emblem Pauldron',
    'ZP06': 'Gorgon Gauntlet Pauldron', 'ZP07': 'Gorgon Layered Pauldron',
}

def prepare(source, data_root):
    folder = data_root / DIRECTORY
    folder.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder.parent, prefix='.proha-') as temp:
        staging = Path(temp) / 'proha-v1'
        (staging / 'models').mkdir(parents=True)
        models = []
        with zipfile.ZipFile(source) as package:
            rows = csv.reader(io.StringIO(package.read('inventory.csv').decode('utf-8-sig')), delimiter=';')
            next(rows)
            for code, source_name, frame, slot, member, *_, digest in rows:
                target_frame = 'Tacticus' if code.startswith('T') else 'Terminator'
                if code not in NAMES or member != f'models/{target_frame}/{code}.glb':
                    raise ValueError(f'Unknown model or path: {code}')
                content = package.read(member)
                if hashlib.sha256(content).hexdigest() != digest:
                    raise ValueError(f'Reviewed hash mismatch: {code}')
                (staging / 'models' / (code+'.glb')).write_bytes(content)
                models.append(dict(id=code, name=NAMES[code], sourceName=source_name, bytes=len(content),
                                   frame='Tactical' if target_frame=='Tacticus' else 'AstartesTerminator',
                                   slot=slot, sha256=digest))
        if sorted(m['id'] for m in models) != sorted(NAMES):
            raise ValueError('Incomplete or duplicate Proha inventory')
        manifest = dict(schema='iron-hands-forge-proha-v1', models=models)
        (staging/'manifest.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False)+'\n', encoding='utf-8')
        if folder.exists():
            expected = sorted(p.relative_to(staging) for p in staging.rglob('*') if p.is_file())
            existing = sorted(p.relative_to(folder) for p in folder.rglob('*') if p.is_file())
            if expected != existing or any((folder/p).read_bytes()!=(staging/p).read_bytes() for p in expected):
                raise ValueError('Destination already contains a different Proha library')
        else:
            os.replace(staging, folder)
    print(f'{len(models)} verified models in {folder}')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('review_zip',type=Path)
    parser.add_argument('data_root',type=Path)
    args=parser.parse_args()
    prepare(args.review_zip,args.data_root)
