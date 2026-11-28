"""Bake offline SM2 actor-specific carry motions for Forge from retail SANI and NMB."""
import argparse
import hashlib
import json
import math
import struct
import zipfile
from pathlib import Path

import numpy as np

from prepare_melee_motion import ANIMATION_ROOT, MORPHEME, read_native
from prepare_motion import atomic_json

CONFIG = Path(__file__).resolve().parents[1] / 'shared/motion-bindings.json'
PROFILE_WPN = {'pistol': 0, 'rifle': 1, 'heavy': 2}
CATEGORIES = {'one handed gun': 'pistol', 'two handed gun': 'rifle', 'two handed heavy gun': 'heavy'}
ARMS = {'pistol': 'L', 'heavy': 'RL', 'rifle': 'RL', 'shield': 'L'}


def unit(v):
    length = np.linalg.norm(v)
    if length < 1.e-9:
        raise ValueError('Degenerate skeletal direction')
    return v / length


def rotation(q):
    x, y, z, w = unit(q)
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                     [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                     [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])


def quaternion(m):
    diagonal = np.diag(m)
    w2 = (1 + diagonal.sum()) / 4
    if w2 > .15:
        w = math.sqrt(w2)
        return unit(np.array([m[2,1]-m[1,2], m[0,2]-m[2,0], m[1,0]-m[0,1], 4*w*w])) 
    i = int(np.argmax(diagonal))
    j, k = (i+1) % 3, (i+2) % 3
    q = np.empty(4)
    q[i] = math.sqrt(max(0, 1 + m[i,i] - m[j,j] - m[k,k])) / 2
    q[j] = (m[i,j] + m[j,i]) / (4*q[i])
    q[k] = (m[i,k] + m[k,i]) / (4*q[i])
    q[3] = (m[k,j] - m[j,k]) / (4*q[i])
    return unit(q)


def align(a,b):
    a, b = unit(a), unit(b)
    cosine = np.clip(np.dot(a,b), -1., 1.)
    if cosine < -0.999999:
        e = np.eye(3)[np.argmin(np.abs(a))]
        axis = unit(np.cross(a,e))
        return 2*np.outer(axis,axis)-np.eye(3)
    v = np.cross(a,b)
    skew = np.array([[0,-v[2],v[1]],[v[2],0,-v[0]],[-v[1],v[0],0]])
    return np.eye(3) + skew + skew @ skew / (1+cosine)


def matrix(pos, rot):
    m = np.eye(4)
    m[:3,3], m[:3,:3] = pos, rotation(rot)
    return m


def read_rig(data):
    file=data/'assets/characters/SM2-retail-constructors/source-v5/cc_sm_constructor_soldier.glb'
    with file.open('rb') as stream:
        header=stream.read(20); size,=struct.unpack_from('<I',header,12)
        nodes=json.loads(stream.read(size))['nodes']
    parental={nodes[i]['name']:n['name'] for n in nodes for i in n.get('children',[]) if 'name'in n and 'name' in nodes[i]}
    for side in 'RL':
        assert [parental[x+side] for x in ('HAND','ARM2','ARM1')]==['ARM2'+side,'ARM1'+side,'clavicle'+side]
    assert parental['Gun_pose']=='GUN_ANIM' and parental['GUN_ANIM']=='BACKup'
    return parental


def arm_frames(data):
    tracks={ch['name']:ch for ch in data['channels']}
    result=[]
    for frame in range(data['frameCount']):
        # All three chains branch from BACKup. Common ancestors cancel in gun-local space.
        world={}
        for chain in (['GUN_ANIM','Gun_pose'],*[['clavicle'+s,'ARM1'+s,'ARM2'+s,'HAND'+s] for s in 'RL']):
            parent=np.eye(4)
            for joint in chain:
                track=tracks[joint]
                parent=parent @ matrix(track['positions'][frame],track['rotations'][frame])
                world[joint]=parent
        result.append(world)
    return result


def carry_source(w, archive_entries):
    selector=round(w['native']['wpnType']*100)
    # The registered controller calls the base rifle WPN10; other scalar IDs
    # are represented in hundredths, including WPN000 and WPN020.
    suffix='10' if selector==100 else f'{selector:03d}'
    ending='/tacticus_wpn'+suffix+'_blind_hold_intercessor'
    if ending in archive_entries:
        return archive_entries[ending], 'actor selector'
    if selector in (104,141):
        sibling={104:'101',141:'140'}[selector]
        return archive_entries['/tacticus_wpn'+sibling+'_blind_hold_intercessor'], 'shared weapon-family hold'
    if selector==221:
        return archive_entries['/tacticus_wpn220_blind_hold_intercessor'], 'shared heavy flamer hold'
    if selector in (10,30,40,50):
        return 'loco/walk/no_aim/tacticus_wpn0_walk_fwd_intercessor', 'one-handed locomotion hold'
    raise ValueError('No known native grip selector for '+w['id']+' / '+str(selector))


def reach_shift(arms):
    # A common weapon translation keeps both limbs inside their reachable
    # spheres without translating a wrist away from its authored gun-local grip.
    shift=np.zeros(3)
    for _ in range(30):
        before=shift.copy()
        for a, length, dest in arms:
            delta=dest+shift-a; distance=np.linalg.norm(delta)
            if distance>length-.00005:
                shift-=delta*(1-(length-.00005)/distance)
        if np.linalg.norm(before-shift)<1e-8:
            break
    return shift


def fit_arm(A,B,C,goal):
    a,b,c=A[:3,3],B[:3,3],C[:3,3]
    l1, l2=np.linalg.norm(b-a),np.linalg.norm(c-b)
    axis=unit(goal[:3,3]-a)
    d=np.clip(np.linalg.norm(goal[:3,3]-a),abs(l1-l2)+1e-6,l1+l2-1e-6)
    along=(l1*l1-l2*l2+d*d)/(2*d)
    bend=b-a-axis*np.dot(b-a,axis)
    if np.linalg.norm(bend)<1e-7: bend=np.cross(axis,np.eye(3)[np.argmin(np.abs(axis))])
    elbow=a+axis*along+unit(bend)*math.sqrt(max(0,l1*l1-along*along))
    wrist=a+axis*d
    upper_delta=align(b-a,elbow-a)
    upper=upper_delta @ A[:3,:3]
    lower=align(upper_delta@(c-b),wrist-elbow) @ upper_delta @ B[:3,:3]
    return upper,lower,goal[:3,:3],np.linalg.norm(wrist-goal[:3,3])


def constant_or_samples(values):
    arr=np.asarray(values)
    for i in range(1,len(arr)):
        if np.dot(arr[i-1],arr[i])<0:arr[i]*=-1
    if np.max(np.abs(arr-arr[0])) < 1e-7:return {'rotation':arr[0].round(9).tolist()}
    return {'rotations':arr.round(9).tolist()}


def fit_pose(cycle, cycle_frames, hold, arms, reference):
    held=arm_frames(hold)[0]
    held_tracks={t['name']:t for t in hold['channels']}
    relative={side:np.linalg.inv(held['Gun_pose']) @ held['HAND'+side] for side in arms}
    # Heavy plasma and flamer have a distinct native carry angle as well as finger poses.
    # Apply its delta within the moving gun frame so the original gait still drives it.
    base_gun=arm_frames(reference)[0]['Gun_pose']
    hold_delta=np.linalg.inv(base_gun) @ held['Gun_pose']
    samples={prefix+side:[] for side in arms for prefix in ('ARM1','ARM2','HAND')}
    offsets=[]; orientations=[]; peak_shift=0; peak_error=0
    for w in cycle_frames:
        gun=w['Gun_pose'] @ hold_delta
        targets={side:gun@relative[side] for side in arms}
        reach=[]
        for side,dst in targets.items():
            a,b,c=[w[n+side][:3,3] for n in ('ARM1','ARM2','HAND')]
            reach.append((a,np.linalg.norm(a-b)+np.linalg.norm(b-c),dst[:3,3]))
        shift=reach_shift(reach)
        peak_shift=max(peak_shift,np.linalg.norm(shift))
        offsets.append(np.linalg.solve(w['GUN_ANIM'][:3,:3], gun[:3,3]+shift-w['GUN_ANIM'][:3,3]))
        orientations.append(quaternion(w['GUN_ANIM'][:3,:3].T @ gun[:3,:3]))
        for side,goal in targets.items():
            goal[:3,3]+=shift
            upper,lower,hand,error=fit_arm(*(w[n+side] for n in ('ARM1','ARM2','HAND')),goal)
            peak_error=max(peak_error,error)
            for joint,global_rot,parent_rot in [('ARM1',upper,w['clavicle'+side][:3,:3]),('ARM2',lower,upper),('HAND',hand,lower)]:
                samples[joint+side].append(quaternion(parent_rot.T@global_rot))
    if peak_error>.0005:raise ValueError('The native grip is outside both arms: '+str(peak_error))
    joints={joint:constant_or_samples(values) for joint,values in samples.items()}
    for side in arms:
        for digit in range(1,6):
            for link in range(1,4):
                name=f'{side}{digit}_fing{link}'
                joints[name]={'rotation':held_tracks[name]['rotations'][0]}
    if peak_shift>1e-7 or not np.allclose(hold_delta,np.eye(4),atol=1e-7):
        joints['Gun_pose']={**constant_or_samples(orientations),'positions':np.array(offsets).round(9).tolist()}
    return {'joints':joints,'sourceEntry':hold['sourceEntry'],'sourceSha256':hold['sourceSha256'],'activeHands':arms,'basePoseEntry':reference['sourceEntry'],
            'maxWristError':round(float(peak_error),8),'maxWeaponFitTranslation':round(float(peak_shift),7)}


def prepare(game, data, catalogue, config_file):
    config=json.loads(config_file.read_bytes())['firearmCarry']
    rows=json.loads(catalogue.read_bytes())
    if isinstance(rows,dict):rows=rows['firearms']
    if sorted(w['id'] for w in rows)!=config['ids']:raise ValueError('Runtime firearm IDs differ from the native catalogue')
    read_rig(data)
    target=data/'assets/animations'
    manifest={'schema':'iron-hands-forge-firearm-motion-v1','version':1,'completed':False,'clips':[],
              'carryRevision':config['revision'],'grips':{},'scope':'Native actor-selected holds on native weapon-category gait cycles. Offline two-bone wrist fit to the native gun-local hand frames.'}
    default=game/'client_pc/root/paks/client/default'
    with zipfile.ZipFile(default/'default_animation.pak') as archive:
        paths={p[len(ANIMATION_ROOT):-5] for p in archive.namelist() if p.startswith(ANIMATION_ROOT) and p.endswith('.sani')}
        paths_by_suffix={'/'+p.rsplit('/',1)[-1]:p for p in paths if p.startswith('weapons/') and '_blind_hold_intercessor' in p}
        graph=archive.read(MORPHEME); manifest['networkSha256']=hashlib.sha256(graph).hexdigest()
        decoded={}
        def source(name):
            if name not in decoded:
                if ('primaris/tacticus/'+name).encode() not in graph:raise ValueError('Animation absent from controller graph: '+name)
                decoded[name]=read_native(archive,name,channel_count=None)
            return decoded[name]
        products=[]
        for gait in ('walk','run'):
            cycles={}
            for profile,wpn in PROFILE_WPN.items():
                base=('loco/walk/no_aim/' if gait=='walk' else 'loco/run/')+f'tacticus_wpn{wpn}_{gait}_fwd_intercessor'
                cycles[profile]=source(base)
            shield=next(p for p in paths if p.endswith('/tacticus_shield_'+gait+'_fwd_intercessor'))
            cycles['shield']=source(shield)
            for cycle in cycles.values():
                cycle['trajectoryApplyDefault']=False
                cycle['coordinateSystem']={'space':'Saber native joint local coordinates','quaternionOrder':'xyzw'}
            tracks={k:arm_frames(v) for k,v in cycles.items()}
            packet=dict(cycles['rifle'])
            packet.update(firearmCarryRevision=config['revision'],firearmGrips={},firearmHolds={},firearmGaits={k:v for k,v in cycles.items() if k!='rifle'})
            for weapon in rows:
                profile=CATEGORIES[weapon['native']['category']]
                name,evidence=carry_source(weapon,paths_by_suffix); hold=source(name)
                if evidence!='one-handed locomotion hold':
                    graph_label='anim|LOCO|loco2|blind_holdings|'+name.rsplit('/',1)[-1].replace('_intercessor','')
                    if graph_label.encode() not in graph:raise ValueError('Missing hold in the native locomotion branch: '+graph_label)
                entry={'profile':profile}
                for variant in ([profile,'shield'] if profile=='pistol' else [profile]):
                    key=variant+'_'+hold['clip']
                    entry['shieldPoseKey' if variant=='shield' else 'poseKey']=key
                    if key not in packet['firearmHolds']:
                        reference=hold
                        if profile in ('rifle','heavy'):
                            code='10' if profile=='rifle' else '200'
                            reference=source(paths_by_suffix['/tacticus_wpn'+code+'_blind_hold_intercessor'])
                        packet['firearmHolds'][key]=fit_pose(cycles[variant],tracks[variant],hold,ARMS[variant],reference)
                packet['firearmGrips'][weapon['id']]=entry
                manifest['grips'][weapon['id']]={'actor':weapon['native']['actor'],'wpnType':weapon['native']['wpnType'],
                        'profile':profile,'sourceEntry':hold['sourceEntry'],'sourceSha256':hold['sourceSha256'],'selection':evidence}
            file=config['clips'][gait]['output']
            report={'gait':gait,'output':file,'frameCount':packet['frameCount'],'fps':packet['fps'],'duration':packet['duration'],
                    'gaits':{k:{a:v[a] for a in ('clip','frameCount','fps','duration','sourceEntry','sourceSha256')} for k,v in cycles.items()}}
            products.append((target/file,packet,report))
        for path,packet,report in products:
            atomic_json(path,packet)
            report.update(sha256=hashlib.sha256(path.read_bytes()).hexdigest(),bytes=path.stat().st_size)
            manifest['clips'].append(report)
    manifest['completed']=True
    atomic_json(target/'SM2-firearms/manifest.json',manifest)
    return manifest


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--game',type=Path,required=True)
    parser.add_argument('--data-root',type=Path,required=True)
    parser.add_argument('--catalog',type=Path)
    parser.add_argument('--config',type=Path,default=CONFIG)
    args=parser.parse_args()
    cat=args.catalog or args.data_root/'assets/customization/firearms-v1/manifest.json'
    result=prepare(args.game,args.data_root,cat,args.config)
    print('Prepared',len(result['grips']),'firearm grips for walk and run.')

