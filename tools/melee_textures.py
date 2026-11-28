"""Read SM2's native PC texture descriptors and embed preview-sized actor texture maps."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
import re
import struct

import numpy as np
from PIL import Image


def dds(width, height, dxgi, payload):
    fields = [124, 0x81007, height, width, len(payload), 0, 1] + [0] * 11
    fields += [32, 4, int.from_bytes(b'DX10', 'little'), 0, 0, 0, 0, 0, 0x1000, 0, 0, 0, 0]
    return b'DDS ' + struct.pack('<31I5I', *fields, dxgi, 3, 0, 1, 0) + payload


class NativeTextures:
    def __init__(self, pak_directory, materials):
        self.slots = {}
        self.maps = {}
        with ZipFile(pak_directory / 'resources.pak') as descriptors:
            for material in sorted(materials):
                name = material.removeprefix('default_')
                td = descriptors.read('td/' + name + '.td.resource').decode('utf-8-sig')
                for suffix in ('', '_nm'):
                    texture = name + suffix
                    entry = 'pct/' + texture + '.pct.resource'
                    if 'res://' + entry not in td.splitlines() and not any(
                        line.strip() == '- res://' + entry for line in td.splitlines()
                    ):
                        if suffix:
                            continue
                        raise ValueError('Missing native diffuse link for ' + material)
                    text = descriptors.read(entry).decode('utf-8-sig')
                    fields = {key: int(number) for key, number in re.findall(r'^\s*(sx|sy|format):\s*(\d+)', text, re.M)}
                    width, height = fields['sx'], fields['sy']
                    levels = re.findall(r'^- ([^\r\n]+\.pct_mip)\s*$', text, re.M)
                    level = 0
                    while max(width, height) > 512 and level + 1 < len(levels):
                        width, height = max(1, width // 2), max(1, height // 2)
                        level += 1
                    self.slots[levels[level]] = (material, suffix, width, height, fields['format'])
        remaining = self.slots.copy()
        for path in sorted((pak_directory / 'default').glob('default_pct_*.pak')):
            with ZipFile(path) as archive:
                for info in archive.infolist():
                    mip = info.filename.rsplit('/', 1)[-1]
                    if mip not in remaining:
                        continue
                    material, suffix, width, height, fmt = remaining.pop(mip)
                    dxgi = {51: 98, 52: 98, 36: 83}[fmt]
                    payload = archive.read(info)
                    if len(payload) != ((width + 3) // 4) * ((height + 3) // 4) * 16:
                        raise ValueError('Unexpected native mip size for ' + mip)
                    img = Image.open(BytesIO(dds(width, height, dxgi, payload))).convert('RGB')
                    if suffix:
                        xy = np.asarray(img, dtype=np.float32)[:, :, :2] / 127.5 - 1.
                        xy[:, :, 1] *= -1.
                        normal_z = np.sqrt(np.maximum(1. - np.sum(xy ** 2, axis=2), 0.))
                        pixels = np.dstack([xy, normal_z])
                        img = Image.fromarray(np.uint8(np.clip((pixels + 1.) * 127.5, 0., 255.)))
                    stream = BytesIO()
                    img.save(stream, 'PNG', compress_level=6)
                    self.maps[material, suffix] = (mip, stream.getvalue())
            if not remaining:
                break
        if remaining:
            raise ValueError(f'Game mip data missing: {sorted(remaining)}')

    def embed(self, document, binary):
        document['images'], document['textures'] = [], []
        for material in document['materials']:
            name = material['name']
            pbr = material['pbrMetallicRoughness']
            pbr.update(baseColorFactor=[1, 1, 1, 1], metallicFactor=0.0, roughnessFactor=0.7)
            material.pop('doubleSided', None)
            for suffix in ('', '_nm'):
                if (name, suffix) not in self.maps:
                    continue
                title, content = self.maps[name, suffix]
                binary.extend(b'\0' * (-len(binary) % 4))
                view = len(document['bufferViews'])
                document['bufferViews'].append(dict(buffer=0, byteOffset=len(binary), byteLength=len(content)))
                binary.extend(content)
                index = len(document['textures'])
                document['images'].append(dict(name=title, mimeType='image/png', bufferView=view))
                document['textures'].append(dict(source=index))
                if suffix:
                    material['normalTexture'] = dict(index=index)
                else:
                    pbr['baseColorTexture'] = dict(index=index)

