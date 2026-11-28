"""Build Forge's portable, faction-specific default melee models from the local SM2 archives.

Run with Python, NumPy and Pillow. Inputs include Forge's skin-safe AstartesExtractor
and the two canonical, full Bulwark constructors (run prepare_astartes_geometry.py
for cc_ch_constructor_tank when the Chaos catalogue contains a reduced subset).
All game and class inputs are read-only. No reference to the game is needed at runtime.
"""
import argparse
import concurrent.futures
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import struct
import subprocess
import tempfile
from types import SimpleNamespace
from zipfile import ZipFile

import numpy as np

from canonical_math import local
from melee_textures import NativeTextures
from prepare_astartes_library import compact
from prepare_catalog import parse_sso

SKINS = 'ssl/melee/weapon_actors/melee_skins_library.sso'
FACTORY = 'ssl/melee/weapon_actors/melee_actor_factory.sso'
APPEARANCE = 'ssl/main/user/progression/weapons_mastery/appearance/weapon_appearance_library_pvp.sso'
SKILLS = 'ssl/main/user/weapon_loadouts/skills/weapon_loadout_skills_library.sso'
EQUIPMENT = 'ssl/weapons/weapon_user/loadout_system/equipment_preset_marine.sso'
REGIONS = 'ssl/geom_customizer/melee/geom_customizer_preset_melee.sso'
TITLES = {'power_halberd':'Omnissian Power Axe', 'thunder_hammer_one_handed':'Power Maul'}
CHAOS_TITLES = {'power_axe':'Chainaxe', 'thunder_hammer_one_handed':'Power Mace', 'power_halberd':'Chaos Omnissian Power Axe'}
MODES = [('loyalist', 'PLR_LOYALIST', 'PVE'), ('chaos', 'PLR_CHAOS', 'PVP')]
FRAMES = ('SOLDIER', 'SNIPER', 'SUPPORT', 'TANK', 'RAIDER', 'BERSERK', 'ENGINEER')


def read_json(path):
    return json.loads(path.read_bytes().decode('utf-8-sig'))


def describe(game, mod):
    def read(archive, entry):
        return parse_sso(archive.read(entry).decode('utf-8-sig'), entry)
    rows = []
    with ZipFile(game/'default/default_other.pak') as archive, ZipFile(mod) as astartes:
        appearances = read(archive, APPEARANCE)['weapons']
        factory = read(archive, FACTORY)['actorDescs']
        skins = read(archive, SKINS)['meleeActors']
        equipment = read(archive, EQUIPMENT)
        regions = read(archive, REGIONS)['regions']
        skill_data = read(astartes, SKILLS)
        for weapon, entry in appearances.items():
            if not weapon.startswith('melee_'):
                continue
            family = weapon.removeprefix('melee_')
            common = next(skin for skin in entry['tiers']['COMMON']['skins'] if skin['packUid'] == '01')
            for faction, team, mode in MODES:
                skin = common['meleeSkinUids'][team]['__value']
                actor_set = skins['power_fist_fake' if family == 'power_fist' else family]
                variant = actor_set['skins'][skin]
                actor = variant.get('meleeActorOverride', actor_set['defaultMeleeActor'])
                actor_config = factory[actor]['type']
                cls = 'ssl/weapons/melee/weapon_actors/' + actor_config['__type'] + '.cls'
                config = read(archive, cls)['properties']
                template = actor_config.get('properties', {}).get('geom', {}).get('nameTpl', config['geom']['nameTpl'])
                fist = family == 'power_fist'
                if fist:
                    selector = ('ch_' if faction=='chaos' else '') + 'powerfist_01_grp'
                    selected = [mesh for name in variant['geomCustomizerRegions'] for mesh in regions[name]['meshes']]
                    if selector not in selected:
                        raise ValueError('Missing source Power Fist region')
                    category, socket = 'armour', 'HANDR'
                else:
                    category = config['prop_equipment']['loadoutItemCategoryUid']
                    slot = equipment['itemDescs'][category]['type']['activeSlotUid']
                    socket = equipment['slotDescs'][slot]['type']['locator']
                class_ids, packs = [], {}
                for suffix in FRAMES + (('CHARACTER_MOD_1', 'CHARACTER_MOD_2', 'CHARACTER_MOD_3') if faction == 'loyalist' else ()):
                    pack_names = skill_data['masteryPacks'][mode + '_' + suffix]['__value']
                    compatible = [name for name in pack_names if weapon in skill_data['weaponSkillPacks'][name].get('meleeWeapons', {})]
                    if compatible:
                        frame = ('CHAOS_' if faction=='chaos' else '') + 'PVE_PVP_' + suffix
                        class_ids.append(frame)
                        packs[frame] = compatible
                if not class_ids:
                    raise ValueError('No playable Forge class for ' + faction + '-' + family)
                ident = faction + '-' + family
                label = TITLES.get(family, family.replace('_',' ').title())
                if faction == 'chaos':
                    label = CHAOS_TITLES.get(family, 'Chaos ' + label)
                native = dict(skill=weapon, skin=skin, actor=actor, actorClass=cls, template=template, skillPacks=packs,
                              templateSource=FACTORY if 'nameTpl' in actor_config.get('properties', {}).get('geom', {}) else cls)
                if fist:
                    native.update(effectsTemplate=template, template='cc_' + ('ch' if faction=='chaos' else 'sm') + '_constructor_tank', selector=selector)
                rows.append(dict(id=ident, family=family, faction=faction, label=label, classIds=class_ids,
                                 file=ident+'.glb', socket=socket, category=category,
                                 mount=dict(position=[0,0,0],rotation=[0,0,0,1]), native=native))
    return rows


def read_glb(path):
    with path.open('rb') as stream:
        magic, ver, size, count, kind = struct.unpack('<5I', stream.read(20))
        if (magic,ver,size,kind) != (0x46546c67,2,path.stat().st_size,0x4e4f534a):
            raise ValueError(path)
        doc=json.loads(stream.read(count))
        count, kind=struct.unpack('<2I',stream.read(8))
        if kind!=0x004e4942:
            raise ValueError(path)
        return doc, bytearray(stream.read(count))


def write_glb(path, doc, data):
    doc['buffers']=[{'byteLength':len(data)}]
    data.extend(b'\0'*(-len(data)%4))
    desc=json.dumps(doc,separators=(',',':')).encode()
    desc+=b' '*(-len(desc)%4)
    with path.open('wb') as stream:
        stream.write(struct.pack('<5I',0x46546c67,2,28+len(desc)+len(data),len(desc),0x4e4f534a))
        stream.write(desc)
        stream.write(struct.pack('<II',len(data),0x004e4942))
        stream.write(data)


def mesh_choice(meta, row):
    objs={o['id']:o for o in meta['objectMetadata']}
    @lru_cache(None)
    def ancestors(i):
        item=objs[i]
        parent=item.get('parentId')
        return [item['name']] + (ancestors(parent) if parent in objs else [])
    def include(mesh):
        chain=ancestors(mesh['objectId'])
        if mesh['lod']!=0:
            return False
        native=row['native']
        if row['family']=='power_fist':
            return native['selector'] in chain
        # The retail files retain a separate detached/drop proxy outside the held
        # actor body, sometimes carrying the very same material as the real mesh.
        held='body' in chain or (native['template']=='wpn_power_axe_01' and mesh['name']=='base_01')
        return held and mesh['material'].startswith('default_wpn')
    result=[(i,m) for i,m in enumerate(meta['meshes']) if include(m)]
    if not result:
        raise ValueError('No meshes on native actor '+row['id'])
    return result


def rigid_model(path, chosen, meta):
    doc,blob=read_glb(path)
    nodes=doc['nodes']
    parents={child:i for i,n in enumerate(nodes) for child in n.get('children',[])}
    @lru_cache(None)
    def world(i):
        m=local(nodes[i])
        return world(parents[i]) @ m if i in parents else m
    node_by_mesh={n['mesh']:i for i,n in enumerate(nodes) if 'mesh' in n}
    out={'asset':{'version':'2.0','generator':'Iron Hands Forge native melee'},'scene':0,'scenes':[{'nodes':[]}],
         'nodes':[],'meshes':[],'materials':[],'bufferViews':[],'accessors':[]}
    binary=bytearray()
    sizes={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
    formats={5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}
    def copy_acc(ai, name, matrix):
        a=doc['accessors'][ai].copy()
        v=doc['bufferViews'][a.pop('bufferView')]
        dt=np.dtype(formats[a['componentType']])
        dim=sizes[a['type']]
        arr=np.ndarray((a['count'],dim),dtype=dt,buffer=blob,offset=v.get('byteOffset',0)+a.pop('byteOffset',0),
                       strides=(v.get('byteStride',dim*dt.itemsize),dt.itemsize))
        if name=='POSITION':
            arr=(arr @ matrix[:3,:3].T + matrix[:3,3]).astype('<f4')
            a['min']=arr.min(axis=0).tolist()
            a['max']=arr.max(axis=0).tolist()
        if name=='NORMAL':
            arr=arr @ np.linalg.inv(matrix[:3,:3])
            arr=(arr/np.maximum(np.linalg.norm(arr,axis=1,keepdims=True),1e-20)).astype('<f4')
        if not np.isfinite(arr).all():
            raise ValueError('Invalid native geometry')
        binary.extend(b'\0'*(-len(binary)%4))
        a['bufferView']=len(out['bufferViews'])
        out['bufferViews'].append(dict(buffer=0,byteOffset=len(binary),byteLength=arr.nbytes))
        binary.extend(arr.tobytes())
        out['accessors'].append(a)
        return len(out['accessors'])-1
    mat_ids={}
    for old, record in chosen:
        matrix=world(node_by_mesh[old])
        if np.linalg.det(matrix[:3,:3])<=0:
            raise ValueError('Reflected actor mesh needs a winding correction: '+record['name'])
        name=record['name']
        material=record['material']
        if material not in mat_ids:
            mat_ids[material]=len(mat_ids)
            out['materials'].append(dict(name=material,pbrMetallicRoughness={}))
        prims=[]
        for p in doc['meshes'][old]['primitives']:
            attrs=p['attributes']
            if not record['skinProfileAudit']['originalUVChannels']:
                raise ValueError('Missing source UV on '+material)
            # UV0 in the private extractor is a temporary anti-weld ID. UV1 is the source material UV.
            out_attrs={k:copy_acc(attrs[src],k,matrix) for k,src in (('POSITION','POSITION'),('NORMAL','NORMAL'),('TEXCOORD_0','TEXCOORD_1'))}
            prims.append(dict(attributes=out_attrs,indices=copy_acc(p['indices'],'indices',matrix),material=mat_ids[material]))
        index=len(out['meshes'])
        out['meshes'].append(dict(name=name,primitives=prims))
        out['nodes'].append(dict(name=name,mesh=index))
        out['scenes'][0]['nodes'].append(index)
    return out,binary


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('game','astartes','data-root','cache','extractor','dotnet','chaos-constructor'):
        parser.add_argument('--'+name,type=Path,required=True)
    args=parser.parse_args()
    pak=args.game/'client_pc/root/paks/client'
    rows=describe(pak,args.astartes)
    args.cache.mkdir(parents=True,exist_ok=True)
    def extract(row):
        template=row['native']['template']
        target=args.cache/'raw'/template
        subprocess.run([str(args.dotnet),str(args.extractor),'--game',str(args.game),'--data-root',str(args.cache),
                        '--out',str(target),'--asset',template],stdout=subprocess.DEVNULL,check=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(extract,[row for row in rows if row['family']!='power_fist']))
    files, materials={},set()
    for row in rows:
        name=row['native']['template']
        source=args.cache/'raw'/name/(name+'.glb')
        if row['family']=='power_fist':
            source=(args.chaos_constructor if row['faction']=='chaos' else
                    args.data_root/'assets/characters/SM2-retail-constructors/source-v5'/(name+'.glb'))
        metadata=read_json(source.with_suffix('.json'))
        if metadata['asset']!=name or metadata.get('transformValidation')!='passed':
            raise ValueError('Unverified actor extraction '+name)
        chosen=mesh_choice(metadata,row)
        materials.update(m['material'] for _,m in chosen)
        files[row['id']] = source
    textures=NativeTextures(pak,materials)
    output=args.data_root/'assets/customization/melee-v1'
    output.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='melee-',dir=args.cache) as temporary:
        staging=Path(temporary)
        for row in rows:
            target=staging/row['file']
            source=files[row['id']]
            meta=read_json(source.with_suffix('.json'))
            chosen=mesh_choice(meta,row)
            if row['family']=='power_fist':
                if meta.get('restSkinValidation')!='passed':
                    raise ValueError('Unverified Power Fist bind pose')
                model=SimpleNamespace(file=source, records=meta['meshes'],meta=meta,descriptor=lambda:{'glb':row['file']})
                compact(model,target,{mesh['objectId'] for _,mesh in chosen})
                doc,buf=read_glb(target)
                # Keep only joints, selected mesh nodes and their parent chains.
                parents={child:i for i,n in enumerate(doc['nodes']) for child in n.get('children',[])}
                keep={i for i,n in enumerate(doc['nodes']) if 'mesh' in n}
                for s in doc['skins']:
                    keep.update(s['joints'])
                    if 'skeleton' in s:
                        keep.add(s['skeleton'])
                for i in sorted(keep):
                    while i in parents:
                        i=parents[i]
                        keep.add(i)
                remap={old:new for new,old in enumerate(sorted(keep))}
                doc['nodes']=[dict(n) for i,n in enumerate(doc['nodes']) if i in keep]
                for n in doc['nodes']:
                    if 'children' in n:
                        children=[remap[c] for c in n.pop('children') if c in keep]
                        if children:
                            n['children']=children
                for s in doc['skins']:
                    s['joints']=[remap[i] for i in s['joints']]
                    if 'skeleton' in s:
                        s['skeleton']=remap[s['skeleton']]
                for scene in doc['scenes']:
                    scene['nodes']=[remap[i] for i in scene['nodes'] if i in keep]
            else:
                doc,buf=rigid_model(source,chosen,meta)
            textures.embed(doc,buf)
            write_glb(target,doc,buf)
            row['sha256']=sha256(target.read_bytes()).hexdigest()
            row['native']['parts']=[{'name':mesh['name'],'objectId':mesh['objectId'],'material':mesh['material']} for _,mesh in chosen]
            row['native']['triangles']=sum(m['faces'] for _,m in chosen)
            print(row['id'],target.stat().st_size,row['native']['triangles'],flush=True)
        schema={'schema':'iron-hands-forge-melee-v1','version':1,'sources':dict(appearances=APPEARANCE,skins=SKINS,
                factory=FACTORY,classes=SKILLS,equipment=EQUIPMENT,geometryRegions=REGIONS), 'weapons':rows}
        manifest=staging/'manifest.json'
        manifest.write_text(json.dumps(schema,indent=2)+'\n',encoding='utf8')
        for row in rows:
            (staging/row['file']).replace(output/row['file'])
        manifest.replace(output/'manifest.json')


if __name__=='__main__':
    main()

