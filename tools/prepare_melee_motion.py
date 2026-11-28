"""Prepare faction-independent Forge melee carry previews from the installed SM2 archives."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import zipfile

import numpy as np

from prepare_motion import atomic_json
from sani_decoder import chunks, decode_metadata, decode_q16, decode_trajectory

ANIMATION_ROOT = 'animation/primaris/tacticus/'
LOCOMOTION = {
    'walk': 'loco/walk/no_aim/tacticus_wpn0_walk_fwd_intercessor',
    'run': 'loco/run/tacticus_run_melee_intercessor',
}
MORPHEME = 'morpheme/primaris/primaris.nmb'


def read_native(archive, clip, channel_count=282):
    entry = ANIMATION_ROOT + clip + '.sani'
    raw = archive.read(entry)
    version, table = chunks(raw)
    headers = {c['kind']: c for c in table}
    metadata = decode_metadata(raw, headers[241])
    m = metadata['frameCount']
    side_digest = None
    if 242 in headers:
        channels, floats, validation, _ = decode_q16(raw, headers[242], metadata)
    else:
        header = headers[246]
        payload = raw[header['payload']:header['end']]
        comp, ap, ar, af, fp, fr, ff, cached = struct.unpack_from('<H7I', payload)
        if comp != 2 or not (0 < cached <= m):
            raise ValueError('Unsupported streamed sample encoding: ' + entry)
        side = archive.read(entry + '_data')
        kind, end = struct.unpack_from('<HI', side)
        if kind != 242 or end != len(side):
            raise ValueError('Invalid external track block: ' + entry)
        full = side[6:]
        widths = [4*ap, 6*ar, 2*af]
        prefix_bytes = cached * sum(widths)
        if len(full) != m * sum(widths) or len(payload) < prefix_bytes + 30:
            raise ValueError('Unexpected streamed track length: ' + entry)
        start = len(payload) - prefix_bytes
        offset_cache, offset_full = start, 0
        for width in widths:
            if payload[offset_cache:offset_cache+cached*width] != full[offset_full:offset_full+cached*width]:
                raise ValueError('Inline prefix disagrees with external animation: ' + entry)
            offset_cache += cached * width
            offset_full += m * width
        # Chunk 246 inserts the prefix-frame count after the six Q16 channel counts.
        regular = payload[:26] + payload[30:start] + full
        channels, floats, validation, _ = decode_q16(regular, {'payload': 0, 'end': len(regular)}, metadata)
        side_digest = hashlib.sha256(side).hexdigest()
    required = ('finite', 'chunkFullyConsumed', 'durationMatchesSamples')
    expected = len(metadata['channelNames']) if channel_count is None else channel_count
    if not all(validation[k] for k in required) or len(channels)!=expected or len(set(metadata['channelNames']))!=expected:
        raise ValueError('Invalid animation tracks: ' + entry)
    return {'schema':'SM2-SANI-TRS-1', 'clip':Path(clip).name, 'sourceEntry':entry,
            'sourceSha256':hashlib.sha256(raw).hexdigest(), 'sourceSidecarSha256':side_digest,
            'fileVersion':version, 'fps':metadata['fps'], 'frameCount':m, 'duration':metadata['duration'],
            'boneNames':metadata['channelNames'], 'times':(np.arange(m)/metadata['fps']).round(9).tolist(),
            'channels':channels, 'floatChannels':floats, 'validation':validation,
            'trajectory':decode_trajectory(raw,headers[244],metadata) if 244 in headers else None}

# Socket and fingers use a resting grip from the family query, without importing
# the fidgets into locomotion. Both two-handed actors carry from GUN_R at rest.
IDLE = 'loco/idle/noaim/wpn0/active/tacticus_wpn0_idle_active_'
GRIPS = {
    'combat_knife': ('knife', IDLE+'combat_knife_v1_intercessor', 5),
    'chainsword': ('chainsword', IDLE+'sword_v1_intercessor', 8),
    'power_axe': ('axe', IDLE+'sword_v1_intercessor', 8),
    'power_sword': ('power_sword', IDLE+'power_sword_v1_intercessor', 5),
    'power_fist': ('fist', IDLE+'power_fist_v1_intercessor', 0),
    'thunder_hammer': ('hammer', IDLE+'thunder_hammer_v3_intercessor', 78),
    'power_halberd': ('helberd', IDLE+'halberd_v3_intercessor', 78),
    'thunder_hammer_one_handed': (None, 'special/ability/parry/hammer_1h/'
        'tacticus_hammer_1h_parry_preparation_intercessor', 0),
}
CONFIG_FILE = Path(__file__).resolve().parents[1] / 'shared' / 'motion-bindings.json'
FINGERS = [f'R{digit}_fing{joint}' for digit in range(1,6) for joint in range(1,4)]


def channel_map(data):
    return {ch['name']:ch for ch in data['channels']}


def quaternion_product(a,b):
    av, bv = a[..., :3], b[..., :3]
    vector = a[..., 3:4]*bv + b[..., 3:4]*av + np.cross(av,bv)
    scalar = a[..., 3:4]*b[..., 3:4] - np.sum(av*bv,axis=-1,keepdims=True)
    return np.concatenate((vector,scalar),axis=-1)


def sample_grip(family, reference, frame, gait_channels):
    item = channel_map(reference)
    names = ['GUN_R', *FINGERS]
    if family == 'power_fist':
        names += [n+'_glove' for n in FINGERS] + ['HANDR_glove','ARM2R_glove']
    pose = {n:{'position':item[n]['positions'][frame], 'rotation':item[n]['rotations'][frame]} for n in names}
    if family == 'power_fist':
        # The alternate forearm starts at the same parent ARM1R as the ordinary
        # forearm. Retain the native fist wrist offset while the base wrist moves.
        for ordinary in ('ARM2R','HANDR'):
            inverse = np.array(item[ordinary]['rotations'][frame]) * [-1,-1,-1,1]
            offset = quaternion_product(inverse,np.array(pose[ordinary+'_glove'].pop('rotation')))
            rot = quaternion_product(np.array(gait_channels[ordinary]['rotations']), offset)
            rot /= np.linalg.norm(rot,axis=1,keepdims=True)
            pose[ordinary+'_glove']['rotations'] = rot.round(10).tolist()
    return pose


def add_carry_fit(base, gait, carry):
    """Offset the upper arm as a unit; fingers, elbow and weapon socket remain native."""
    fit = carry['clearanceFit']
    angles = fit['gaits'][gait]
    pitch, yaw = np.radians([angles['pitchDegrees'], angles['yawDegrees']])/2
    # Native glTF is Y-up; Blender's world X and Z rotations map to native X and Y.
    qx = np.array([np.sin(pitch),0,0,np.cos(pitch)])
    qy = np.array([0,np.sin(yaw),0,np.cos(yaw)])
    correction = quaternion_product(qy,qx)
    channels = channel_map(base)
    parent = np.array([0,0,0,1])
    for name in ('CENTRE','BACKdown','BACKmiddle','BACKup','clavicleR'):
        parent = quaternion_product(parent,np.asarray(channels[name]['rotations']))
    local = quaternion_product(quaternion_product(parent*[-1,-1,-1,1],correction),parent)
    shoulder = channels['ARM1R']
    rotations = quaternion_product(local,np.asarray(shoulder['rotations']))
    rotations /= np.linalg.norm(rotations,axis=1,keepdims=True)
    if shoulder['positionMode']!='fixed':
        raise ValueError('Unexpected animated shoulder translation')
    base['meleeCarryFits']={fit['id']:{'ARM1R':{'position':shoulder['positions'][0],'rotations':rotations.round(10).tolist()}}}
    base['meleeCarryRevision']=carry['revision']


def rig_transforms(path):
    with path.open('rb') as stream:
        magic, version, total, size, kind = struct.unpack('<5I',stream.read(20))
        if (magic,version,kind)!=(0x46546c67,2,0x4e4f534a) or total!=path.stat().st_size:
            raise ValueError('Invalid GLB rig: '+str(path))
        nodes = json.loads(stream.read(size))['nodes']
    if any(any(k in n for k in ('translation','rotation','scale')) for n in nodes):
        raise ValueError('Expected canonical GLB matrix transforms: '+str(path))
    identity = np.eye(4).flatten()
    matrices = {n['name']:np.asarray(n.get('matrix',identity)) for n in nodes if 'name' in n}
    parents = {nodes[i]['name']:n['name'] for n in nodes for i in n.get('children',[]) if 'name' in nodes[i]}
    return matrices,parents


def verify_chaos(data, config, inputs):
    reference = data/'assets/characters/SM2-retail-constructors/source-v5'
    chaos = data/'assets/customization/chaos-v1'
    names = set(inputs[0]['boneNames'])
    animated = {c['name'] for clip in inputs for c in clip['channels'] if 'animated' in (c['positionMode'],c['rotationMode'])}
    required = {'CENTRE','BACKdown','BACKmiddle','BACKup','NECK','HEAD'}
    for side in ('L','R'):
        required |= {b+side for b in ['clavicle','ARM1','ARM2','HAND','LEG1','LEG2','FOOT1','FOOT2']}
        required |= {'GUN_'+side}
    verified = {}
    for class_id,record in config['chaosClasses'].items():
        source_id = record['baseClassId']
        base, base_parents = rig_transforms(reference/(config['classes'][source_id]['asset']+'.glb'))
        model, parents = rig_transforms(chaos/(record['asset']+'.glb'))
        shared = names & set(base) & set(model)
        if not required <= shared:
            raise ValueError('Incomplete Chaos rig: '+class_id)
        inherited=set(config['inheritedOnlyChannels'])|set(record.get('inheritedOnlyChannels',[]))
        checked = shared - inherited
        diffs = {joint:float(np.max(np.abs(base[joint]-model[joint]))) for joint in checked}
        if any(parents.get(j)!=base_parents.get(j) for j in checked) or max(diffs.values())>0.001:
            raise ValueError('Incompatible local rest frames: '+class_id)
        verified[class_id]={'asset':record['asset'],'reference':config['classes'][source_id]['asset'],
            'sharedNativeTracks':len(shared),'checkedLocalRestFrames':len(checked),'requiredBodyAndGripJoints':len(required),
            'maxLocalMatrixElementError':max(diffs.values()),'missingAnimatedHelpers':sorted(animated-set(model))}
    return verified


def prepare(game, data, config_path=CONFIG_FILE):
    data = Path(data).resolve()
    config = json.loads(Path(config_path).read_text(encoding='utf-8'))
    carry = config['meleeCarry']
    if set(carry['families'])!=set(GRIPS):
        raise ValueError('Grip configuration and sources disagree')
    target = data/'assets/animations'
    default = Path(game)/'client_pc/root/paks/client/default'
    manifest = {'schema':'iron-hands-forge-melee-motion-v1','completed':False,'clips':[],'grips':{},
        'networkEntry':MORPHEME,'scope':'Source forward gait with a native held-hand sample. '
        'The preview does not evaluate the game state machine, IK, terrain or active fidgets.',
        'chaosRigs':{}}
    with zipfile.ZipFile(default/'default_animation.pak') as animations, zipfile.ZipFile(default/'default_other.pak') as definitions:
        network = animations.read(MORPHEME)
        manifest['networkSha256']=hashlib.sha256(network).hexdigest()
        gaits={k:read_native(animations,v) for k,v in LOCOMOTION.items()}
        checked=verify_chaos(data,config,list(gaits.values()))
        sources={}
        for family,(query,clip,frame) in GRIPS.items():
            entry = ANIMATION_ROOT + clip + '.sani'
            if entry not in sources:
                sources[entry] = read_native(animations,clip)
            sample = sources[entry]
            if not 0<=frame<sample['frameCount'] or (entry[len('animation/'):-5]).encode() not in network:
                raise ValueError('Missing native grip source in the character graph: '+entry)
            if query:
                suffix = Path(clip).name.removesuffix('_intercessor')
                witness = 'active_idles_query_'+query+'|'+suffix
                if witness.encode() not in network:
                    raise ValueError('Missing source weapon-specific query: '+witness)
            else:
                witness = 'dedicated one-handed hammer preparation, entry pose'
            actor_name='power_fist_fake' if family=='power_fist' else family
            actor='ssl/weapons/melee/weapon_actors/wpn_melee_'+actor_name+'.cls'
            actor_bytes=definitions.read(actor)
            category=re.search(rb'loadoutItemCategoryUid\s*=\s*"([^"]+)"',actor_bytes)
            grip_class=category[1].decode() if category else 'wearable power fist'
            if not category and family!='power_fist':
                raise ValueError('Missing game equipment category for '+family)
            manifest['grips'][family]={'sourceEntry':entry,'sourceSha256':sample['sourceSha256'],
                'sourceSidecarSha256':sample['sourceSidecarSha256'],'sourceFrame':frame,'queryEvidence':witness,
                'actorEntry':actor,'actorSha256':hashlib.sha256(actor_bytes).hexdigest(),'gameEquipmentCategory':grip_class}
            for base in gaits.values():
                base.setdefault('meleeGrips',{})[family] = sample_grip(family,sample,frame,channel_map(base))
        # Verify both base loops belong to the same locomotion branch, while
        # maintaining the independent paths and timing of each source entry.
        branch = 'anim|LOCO|loco2|base_loco|loco|loco_wpn0_f|'
        generated=[]
        for gait,base in gaits.items():
            clip=carry['clips'][gait]
            label='PRIMARIS_WPN0_WALK_FWD' if gait=='walk' else 'PRIMARIS_RUN_MELEE_1'
            if (branch+label).encode() not in network or clip['sourceEntry']!=base['sourceEntry']:
                raise ValueError('Source locomotion graph or binding mismatch')
            output=target/clip['output']
            if output.resolve().parent!=(target/'SM2-melee/decoded').resolve():
                raise ValueError('Unexpected melee motion output location')
            base['coordinateSystem']={'space':'Saber native joint local coordinates','quaternionOrder':'xyzw'}
            base['trajectoryApplyDefault']=False
            add_carry_fit(base,gait,carry)
            generated.append((output,base))
            manifest['clips'].append({**{k:base[k] for k in ['sourceEntry','sourceSha256','fps','frameCount','duration']},
                'gait':gait,'output':clip['output'],'graphNode':branch+label})
        for (output,base),report in zip(generated,manifest['clips'],strict=True):
            atomic_json(output,base)
            report['sha256']=hashlib.sha256(output.read_bytes()).hexdigest()
            report['bytes']=output.stat().st_size
    manifest.update(completed=True,chaosRigs=checked,carryRevision=carry['revision'],clearanceFit=carry['clearanceFit'])
    atomic_json(target/'SM2-melee/manifest.json',manifest)
    return manifest


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--game',required=True,type=Path)
    parser.add_argument('--data-root',required=True,type=Path)
    args=parser.parse_args()
    result=prepare(args.game,args.data_root)
    print(f"{len(result['clips'])} native gait loops, {len(result['grips'])} family grips, {len(result['chaosRigs'])} verified Chaos rigs")
