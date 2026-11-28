"""Bake editable finish regions from the stock Forge weapons into triangle runs.

Usage: python prepare_weapon_surfaces.py DATA_ROOT OUTPUT.mjs
Uses curated finish annotations from the original materials, UV charts and
assembled models. Requires NumPy for this offline authoring step.
"""
import argparse
import json
import struct
from pathlib import Path

import numpy as np
from weapon_firearm_surfaces import native_firearm_roles
from weapon_melee_surfaces import native_melee_roles

# These are construction masks until surface_roles selects the finish. A
# protected grip becomes armour on firearms and leather on melee weapons.
ARMOR, METAL, GRIP, MATTE_ARMOR = range(4)


def primitives(path):
    with path.open("rb") as f:
        magic, version, _, length, chunk = struct.unpack("<4s4I",f.read(20))
        if magic != b"glTF" or version != 2 or chunk != 0x4e4f534a:
            raise ValueError(f"Unsupported source {path}")
        doc = json.loads(f.read(length))
        f.read(8)
        binary = f.read()

    def read(index):
        spec = doc["accessors"][index]
        view = doc["bufferViews"][spec["bufferView"]]
        channels = {"SCALAR":1, "VEC3":3}[spec["type"]]
        dtype = np.dtype({5121:"u1",5123:"<u2",5125:"<u4",5126:"<f4"}[spec["componentType"]])
        return np.ndarray((spec["count"],channels),dtype,buffer=binary,
                          offset=view.get("byteOffset",0)+spec.get("byteOffset",0),
                          strides=(view.get("byteStride",channels*dtype.itemsize),dtype.itemsize))

    for mesh in doc["meshes"]:
        items = []
        for p in mesh["primitives"]:
            if p.get("mode",4) != 4:
                raise ValueError(f"Expected triangles in {path.name}")
            v = read(p["attributes"]["POSITION"])
            triangles = read(p["indices"]).reshape(-1,3) if "indices" in p else np.arange(len(v)).reshape(-1,3)
            mat = doc["materials"][p["material"]]["name"]
            items.append((mesh["name"].lower(), mat.lower(), v, triangles))
        yield items


def connected_faces(triangles):
    # Vertex duplication at native hard edges and UV seams gives a stable logical
    # skin patch. Keep those splits while merging faces within the same patch.
    parent = np.arange(triangles.max()+1)
    while True:
        roots = parent[triangles]
        lowest = roots.min(1)
        if np.all(roots == lowest[:,None]):
            return np.unique(roots[:,0],return_inverse=True)[1]
        for k in range(3):
            np.minimum.at(parent, roots[:,k], lowest)
        parent = parent[parent]


# Inclusive native UV-island ranges. Marked against each faction's own
# ch_*powerfist_*_cc and _spec masks, its albedo and the assembled glove.
# No source texture or game installation is needed to reproduce the result.
# Steel covers the emblem, hardware and connectors. Matte islands cover the
# palm, joint bellows and flexible conduit. Other islands are painted plates.
FIST_CHARTS = {
    "loyalist": {
        "hash": 1040299418,
        METAL: [(28,82),(122,131),(175,177),(219,234)],
        MATTE_ARMOR: [(0,8),(83,94),(215,218),(235,238)],
    },
    "chaos": {
        "hash": 2114234614,
        METAL: [
            (15,37),(39,47),(59,59),(68,70),(90,90),(94,94),(97,97),(136,142),
            (151,151),(155,155),(157,158),(181,181),(187,187),(190,190),(193,193),
            (195,199),(202,212),(215,215),(217,217),(219,219),(221,221),(223,226),
            (229,230),(232,232),(234,234),(236,254),(256,261),(263,276),(292,292),
            (309,311),(313,314),(316,316),(318,318),(320,320),(322,322),(324,329),
            (334,334),(336,336),(338,378),
        ],
        MATTE_ARMOR: [(0,14),(38,38),(277,285),(330,333)],
    },
}


def fist_roles(faction, material, triangles):
    if "undersuit" in material:
        return np.full(len(triangles), MATTE_ARMOR, dtype=np.uint8)
    roles = np.full(len(triangles), ARMOR, dtype=np.uint8)
    native = FIST_CHARTS.get(faction)
    if not native or index_hash(triangles) != native["hash"]:
        return roles
    charts = connected_faces(triangles)
    by_chart = np.full(charts.max()+1, ARMOR, dtype=np.uint8)
    for role in (METAL, MATTE_ARMOR):
        for first, last in native[role]:
            by_chart[first:last+1] = role
    return by_chart[charts]


def snap_to_islands(points, indices, roles):
    charts = connected_faces(indices)
    area = np.linalg.norm(np.cross(points[:,1]-points[:,0], points[:,2]-points[:,0]),axis=1)
    weights = np.maximum(area,1e-14)
    votes = np.stack([np.bincount(charts,weights*(roles==r)) for r in range(3)])
    return votes.argmax(0).astype(np.uint8)[charts]


def paint_small_hardware(v, t, roles, size):
    # Weld UV seams to distinguish whole rivets and pins from a small UV island
    # on a large painted plate.
    _, vertices = np.unique(np.round(v,5),axis=0,return_inverse=True)
    islands = connected_faces(vertices[t])
    lo = np.full((islands.max()+1,3),np.inf)
    hi = np.full_like(lo,-np.inf)
    for i in range(3):
        np.minimum.at(lo,islands,v[t[:,i]])
        np.maximum.at(hi,islands,v[t[:,i]])
    small = np.max(hi-lo,axis=1)<size
    roles[small[islands] & (roles!=GRIP)] = METAL


def gun_regions(family, faction, name, mat, x, y, z):
    roles = np.full(len(x),ARMOR,dtype=np.uint8)
    if name.startswith(("magazine","bolt_","cartridge","barrel","trinket","rotor","tube","ring",
                        "base_ring","base_rotor","sight_","cylinder","cooling","lamo","bayonet")):
        roles.fill(METAL)
        return roles
    if name.startswith(("grip","carry_handle")):
        roles.fill(METAL)
        # The hand-contact span follows the casing colour; the feet stay steel.
        if family == "shotgun_meltagun":
            hand = (y>.28)&(y<.445)
        elif family == "hwpn_support_heavy_meltagun":
            hand = (y>.185)&(z<.755)
        else:
            hand = (z>.40)&(z<.64)&(y>.22)
        roles[hand] = GRIP
        return roles
    # The common rear handgrip is part of the receiver mesh. Its trigger, guard,
    # magazine, and frame sit forward or higher. Other SM2 heavy grips lean further back.
    heavy = family in ("hwpn_support_heavy_bolter","hwpn_pyrecannon","hwpn_support_heavy_meltagun")
    lower = .90*y-.179 if heavy else .50*y-.173
    upper = .58*y-.072 if heavy else .44*y-.079
    grip = (y<-.047)&(y>-.226)&(z>lower)&(z<upper)
    trigger = (y<-.030)&(y>-.109)&(z>upper)&(z<-.050)&(np.abs(x)<.014)
    roles[trigger] = METAL
    # All authored muzzle boundaries are in the native side profile (+Z forward).
    muzzle = {
        "arifle_auto_bolt_rifle":.54,"arifle_bolt_rifle":.65,"arifle_bolt_rifle_tac_reserve":.65,
        "arifle_death_watch_bolt_rifle":.51,"arifle_heavy_bolt_rifle":.83,
        "brifle_bolt_sniper_rifle":.70,"brifle_instigator_bolt_carbine":.38,
        "brifle_marksman_bolt_carbine":.49,"brifle_stalker_bolt_rifle":.52,
        "hgun_assault_bolter":.34,"hgun_bolt_carbine":.54,"hgun_bolt_pistol":.25,
        "hgun_death_watch_bolt_pistol":.24,"hgun_heavy_bolt_pistol":.33,
        "hgun_inferno_pistol":.21,"hgun_plasma_pistol":.49 if faction=="chaos" else .39,
        "hgun_volkite_pistol":.48,"hwpn_las_fusil":.69,"hwpn_pyrecannon":1.17,
        "hwpn_pyroblaster":1.0,"hwpn_support_heavy_bolter":.89,"hwpn_support_heavy_meltagun":.98,
        "hwpn_support_plasma_incinerator":.80,"pwpn_plasma_exterminator":.84,
        "shotgun_meltagun":.67,"smg_bolt_carbine":.53,"smg_occulus_bolt_carbine":.53,
    }[family]
    roles[(z>muzzle)&(y>-.096)]=METAL
    if family=="smg_bolt_carbine":
        grip |= (z>.33)&(z<.56)&(y<-.141)&(y>-.294)
    # These heavy Chaos weapons have the bail fused into the body.
    if family=="hwpn_support_heavy_bolter" and faction=="chaos":
        grip |= (z>.40)&(z<.64)&(y>.22)
    if family in ("hwpn_support_plasma_incinerator","pwpn_plasma_exterminator"):
        grip |= ((z>.045)&(z<.265)&(y>.247)&(y<.308))
    roles[grip] = GRIP
    return roles


def melee_regions(family,faction,name,mat,x,y,z):
    roles = np.full(len(x),METAL,dtype=np.uint8)
    if name.startswith(("tooth","chain_","bolts")):
        return roles
    if family=="chainsword":
        roles.fill(ARMOR)
        roles[(z<-.17)|(y<-.071)|(z>1.39)]=METAL
        hand = (z>-.173)&(z<.133)&(y>-.052)&(y<.053)
    elif family=="combat_knife":
        roles[(z>-.158)&(z<-.09)] = ARMOR
        roles[z>.106] = ARMOR
        hand = (z>-.097)&(z<.117)&(np.abs(y)<.064)
    elif family=="power_sword":
        roles[(z<-.170)|((z>.13)&(z<.33))]=ARMOR
        hand = (z>-.170)&(z<.142)&(np.abs(y)<.062)
    elif family=="power_axe":
        roles[(z>.4)&(y>-.053)&(y<.185)]=ARMOR
        hand=(z>-.32)&(z<(.35 if faction=="chaos" else .22))&(abs(y)<.071)
    elif family=="power_halberd":
        roles[(z>.55)&(y>-.084)&(y<.205)]=ARMOR
        hand=((z>-1.22)&(z<(.50 if faction=="loyalist" else .56)))&(abs(y)<.045)
        if faction=="chaos":
            hand &= (z<-.56)|(z>-.087)
    elif family=="thunder_hammer":
        roles[(z>.85)&(z<1.34)&(abs(y)<.25)] = ARMOR
        hand=(z>-1.04)&(z<.35)&(abs(y)<.053)
    elif family=="thunder_hammer_one_handed":
        roles[(z>.6)&(z<1.00)&(abs(y)<.17)]=ARMOR
        hand=(z>-.33)&(z<(.40 if faction=="chaos" else .245))&(abs(y)<.060)
    else:
        raise ValueError(f"Unmarked melee family {family}")
    roles[hand]=GRIP
    return roles


def surface_roles(family,faction,melee,item):
    mesh,mat,v,t=item
    if melee and family=="power_fist":
        return fist_roles(faction, mat, t)
    native = native_melee_roles if melee else native_firearm_roles
    roles = native(family, faction, mesh, mat, t, connected_faces, index_hash)
    if roles is not None:
        return roles
    points=v[t]
    xyz=points.mean(axis=1).T
    classify = melee_regions if melee else gun_regions
    roles = classify(family,faction,mesh,mat,*xyz)
    roles=snap_to_islands(points,t,roles)
    x,y,z=xyz
    if not melee:
        # A few pistol atlases join the middle of the grip and the flat bow
        # around the trigger in one island. The narrow projecting bow stays metal.
        front_of_grip = .44*y-.075
        guard = (z>front_of_grip)&(z<.04)&(y<-.075)&(y>-.110)&(abs(x)<.035)
        roles[guard & (roles==GRIP)]=METAL
    elif family=="combat_knife":
        # Pommel loops are occasionally part of the same UV chart as the grip.
        roles[(roles==GRIP)&((z>.137)|(y<-.065))]=ARMOR
    elif family=="power_axe" and faction=="chaos":
        # The continuous wrap is one source UV island spanning the grip. The
        # pommel, its four spikes and the ferrule tips overlap its ends in Z,
        # but have separate UV islands and must remain entirely metal.
        charts=connected_faces(t)
        for chart in np.unique(charts[roles==GRIP]):
            faces=charts==chart
            shaft=points[faces,:,2]
            if shaft.min()>-.15 or shaft.max()<.36:
                roles[faces & (roles==GRIP)]=METAL
    elif family=="power_axe":
        roles[(roles==GRIP)&((z<-.29)&(abs(y)>.045))]=METAL
    paint_small_hardware(v,t,roles,.037)
    if not melee:
        roles[roles==GRIP]=ARMOR
    return roles


def pack_runs(roles):
    starts=np.r_[0,1+np.flatnonzero(np.diff(roles)),len(roles)]
    # Keep existing three-finish tables compatible. A negative run stores its
    # length in matte armour (grips, hoses or undersuit fabric).
    lengths=np.diff(starts)
    finishes=roles[starts[:-1]]
    return np.where(finishes==MATTE_ARMOR,-lengths,3*lengths+finishes).tolist()


def index_hash(indices):
    # FNV-1a over index values, independent of accessor width and GLB packing.
    h = 2166136261
    for value in indices.reshape(-1).tolist():
        h=((h^value)*16777619)&0xffffffff
    return h


def bake(root, output):
    patterns = []
    ids = {}
    index = {}
    for directory,key in (("firearms-v1","firearms"),("melee-v1","weapons")):
        base=root/"assets/customization"/directory
        for weapon in json.loads((base/"manifest.json").read_text(encoding="utf-8"))[key]:
            matrix=[]
            for meshes in primitives(base/weapon["file"]):
                row=[]
                for item in meshes:
                    roles=surface_roles(weapon["family"],weapon["faction"],key=="weapons",item)
                    runs=tuple(pack_runs(roles))
                    if runs not in ids:
                        ids[runs]=len(patterns)
                        patterns.append(runs)
                    row.append([ids[runs],index_hash(item[3])])
                matrix.append(row)
            index[weapon["id"]]=matrix
    with output.open("w",encoding="utf-8",newline="\n") as f:
        f.write("// Baked by tools/prepare_weapon_surfaces.py from the native offline weapon catalogue.\n")
        f.write("export const patterns = [\n")
        for runs in patterns:
            f.write("  ["+",".join(map(str,runs))+"],\n")
        f.write("];\nexport const weapons = {\n")
        for weapon,rows in sorted(index.items()):
            f.write("  "+json.dumps(weapon)+":"+json.dumps(rows,separators=(",",":"))+",\n")
        f.write("};\n")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data_root",type=Path)
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    bake(args.data_root,args.output)
