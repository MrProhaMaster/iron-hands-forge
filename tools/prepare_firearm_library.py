"""Build portable, base SM2 firearm GLBs from a local game and the Astartes class table.

Requires NumPy, Pillow and Forge's skin-safe Sm2Extractor. Game archives are read
only during preparation. The runtime uses the generated manifest and GLBs.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from zipfile import ZipFile

from melee_textures import NativeTextures
from prepare_catalog import parse_sso
from prepare_melee_library import (
    APPEARANCE, EQUIPMENT, FRAMES, MODES, SKILLS, read_json, rigid_model, write_glb,
)

SKINS = "ssl/weapons/creator/customization/firearm_skins_library.sso"
REGIONS = "ssl/geom_customizer/geom_customizer_preset_firearm.sso"
UI = "ssl/weapons/ui/ui_firearms_library.sso"
ENGLISH = "texts/strings_english.str"
LIBRARIES = {mode: f"ssl/weapons/creator/firearm_library_{mode.lower()}.sso" for mode in ("PVE", "PVP")}
MOD_FRAMES = ("CHARACTER_MOD_1", "CHARACTER_MOD_2", "CHARACTER_MOD_3")
LOWER_LOD = re.compile(r"_lod[1-9]\d*(?:_|$)", re.IGNORECASE)


def read_sso(archive, entry):
    return parse_sso(archive.read(entry).decode("utf-8-sig"), entry)


def class_loadouts(skills, faction, mode):
    result = {}
    frames = FRAMES + MOD_FRAMES if faction == "loyalist" else FRAMES
    prefix = "CHAOS_PVE_PVP_" if faction == "chaos" else "PVE_PVP_"
    for frame in frames:
        packs = skills["masteryPacks"][f"{mode}_{frame}"]["__value"]
        for pack in packs:
            for slot in ("primary", "secondary"):
                for family in skills["weaponSkillPacks"][pack].get(slot + "Weapons", {}):
                    record = result.setdefault(family, {"slots": set(), "classes": {}})
                    record["slots"].add(slot)
                    record["classes"].setdefault(prefix + frame, []).append(pack)
    return result


def actor_chain(retail, index, actor):
    chain = []
    seen = set()
    name = actor + "_client"
    while name in index:
        if name in seen:
            raise ValueError(f"Cyclic firearm actor inheritance at {name}")
        seen.add(name)
        entry = index[name]
        block = read_sso(retail, entry)
        chain.append((entry, block["properties"]))
        name = block.get("__type")
    if not chain:
        raise ValueError(f"Missing retail firearm class: {actor}")
    return chain


def property_value(chain, group, key, default=None):
    for _, properties in chain:
        if key in properties.get(group, {}):
            return properties[group][key]
    return default


def names_for(family, faction, ui, strings):
    # Campaign Assault Bolter has a retail actor but no retail UI customization row.
    names = ui.get(family, {})
    english_key = names.get("usualName", "")
    key = names.get("usualNameChaos", english_key) if faction == "chaos" else english_key
    fallback = family.split("_", 1)[1].replace("_", " ").title()
    family_name = strings.get(english_key, fallback)
    in_game = strings.get(key, family_name)
    label = in_game
    if "death_watch" in family:
        label = f"Deathwatch {in_game}"
    elif family.endswith("_tac_reserve"):
        label = f"{in_game} (Tactical Reserve)"
    elif in_game == "Defiled":
        label = f"{in_game} ({family_name})"
    return label, {"key": key, "inGameName": in_game, "familyName": family_name}


def describe(pak, mod):
    with ZipFile(pak / "default/default.pak") as archive:
        lines = archive.read(ENGLISH).decode("utf-16").splitlines()
        strings = {}
        for line in lines:
            key, separator, value = line.partition("\t")
            if separator:
                strings[key] = value.strip().strip('"')
    with ZipFile(pak / "default/default_other.pak") as retail, ZipFile(mod) as astartes:
        ui = read_sso(retail, UI)["uiDataList"]
        appearances = read_sso(retail, APPEARANCE)["weapons"]
        skills = read_sso(astartes, SKILLS)
        skins = {w["firearmUid"]: w["skins"] for w in read_sso(retail, SKINS)["skinsGroups"]}
        regions = read_sso(retail, REGIONS)["regions"]
        equipment = read_sso(retail, EQUIPMENT)
        classes = {Path(k).stem: k for k in retail.namelist() if k.endswith(".cls") and "/firearm/" in k}
        libraries = {mode: read_sso(retail, entry)["firearms"] for mode, entry in LIBRARIES.items()}
        rows = []
        for faction, team, mode in MODES:
            for family, skill in sorted(class_loadouts(skills, faction, mode).items()):
                if len(skill["slots"]) != 1:
                    raise ValueError(f"Ambiguous weapon slot for {faction}/{family}")
                descriptor = libraries["PVE"].get(family, {}) | libraries[mode].get(family, {})
                common = appearances.get(family, {}).get("tiers", {}).get("COMMON", {}).get("skins", [])
                base = next((skin for skin in common if skin["packUid"] == "01"), {})
                default_skin = "skin_01_ch" if faction == "chaos" else "skin_01"
                skin = base.get("firearmSkinUids", {}).get(team, {}).get("__value", default_skin)
                variant = skins[family][skin]
                actor = variant.get("overridedActorName", descriptor["actorName"])
                chain = actor_chain(retail, classes, actor)
                template = property_value(chain, "geom", "nameTpl")
                category = property_value(chain, "prop_equipment", "loadoutItemCategoryUid")
                active_slot = equipment["itemDescs"][category]["type"]["activeSlotUid"]
                socket = equipment["slotDescs"][active_slot]["type"]["locator"]
                region_ids = variant.get("geomCustomizerRegions", [])
                mesh_names = list(dict.fromkeys(name for reg in region_ids for name in regions[reg].get("meshes", [])))
                if not template or not mesh_names:
                    raise ValueError(f"Missing COMMON skin or base template for {faction}/{family}")
                label, localization = names_for(family, faction, ui, strings)
                ident = f"{faction}-{family}"
                native = dict(
                    actor=actor, template=template, actorClass=chain[0][0],
                    wpnType=property_value(chain, "prop_firearm_type_settings", "wpnType", 0),
                    category=category, skillPacks=skill["classes"], skin=skin,
                    materialVariant=variant.get("material", ""), regions=region_ids,
                    meshNames=mesh_names, localization=localization,
                )
                if chain[0][0] in astartes.NameToInfo:
                    override = read_sso(astartes, chain[0][0])["properties"]
                    override_tpl = override.get("geom", {}).get("nameTpl")
                    if override_tpl and override_tpl != template:
                        native["astartesActorOverride"] = override_tpl
                        native["astartesWpnType"] = override.get("prop_firearm_type_settings", {}).get("wpnType")
                rows.append(dict(
                    id=ident, family=family, label=label, faction=faction,
                    classIds=list(skill["classes"]), slot=next(iter(skill["slots"])),
                    file=ident + ".glb", socket=socket,
                    mount=dict(position=[0, 0, 0], rotation=[0, 0, 0, 1]), native=native,
                ))
    return rows


def extract_models(templates, args):
    def extract(template):
        folder = args.cache / "raw" / template
        if (folder / (template + ".json")).is_file() and (folder / (template + ".glb")).is_file():
            return
        folder.mkdir(exist_ok=True, parents=True)
        with (folder / "extract.log").open("w", encoding="utf8") as log:
            subprocess.run([
                str(args.dotnet), str(args.extractor), "--game", str(args.game), "--data-root", str(args.cache),
                "--out", str(folder), "--asset", template,
            ], stdout=log, stderr=subprocess.STDOUT, check=True)
        print("Extracted", template, flush=True)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        list(pool.map(extract, sorted(templates)))


def choose_meshes(metadata, row):
    names = set(row["native"]["meshNames"])
    objects = {obj["id"]: obj for obj in metadata["objectMetadata"]}
    selected = []
    for index, mesh in enumerate(metadata["meshes"]):
        if mesh.get("lod") != 0:
            continue
        ancestors = []
        node = objects[mesh["objectId"]]
        while node:
            ancestors.append(node["name"])
            node = objects.get(node.get("parentId"))
        # Some descendant mesh names encode their LOD even when the TPL field is zero.
        if names.intersection(ancestors) and not any(LOWER_LOD.search(name) for name in ancestors):
            selected.append((index, mesh))
    if not selected:
        raise ValueError("Missing native base geometry for " + row["id"])
    return selected


def texture_names_for(row, entries, meta, descriptors):
    objects = {obj["id"]: obj for obj in meta["objectMetadata"]}
    selected = {}
    for _, mesh in entries:
        name = mesh["material"]
        submeshes = objects[mesh["objectId"]]["submeshes"]
        matches = {s["texture"] for s in submeshes if s.get("material") == name}
        if len(matches) != 1:
            raise ValueError(f"Ambiguous material texture for {row['id']}/{name}: {matches}")
        texture = matches.pop()
        variant = row["native"]["materialVariant"]
        if variant and f"td/{texture}_{variant}.td.resource" in descriptors.NameToInfo:
            texture += "_" + variant
        if name in selected and selected[name] != texture:
            raise ValueError(f"Inconsistent texture for {row['id']}/{name}")
        selected[name] = texture
    return selected


def write_model(staging, row, source, meta, entries, names, textures):
    doc, binary = rigid_model(source, entries, meta)
    doc["asset"]["generator"] = "Iron Hands Forge SM2 base firearm"
    for material in doc["materials"]:
        name = material["name"]
        material["extras"] = {"sourceMaterial": name, "sourceTextureDescriptor": names[name]}
        material["name"] = names[name]
    textures.embed(doc, binary)
    for material in doc["materials"]:
        material["name"] = material["extras"]["sourceMaterial"]
        if "baseColorTexture" not in material["pbrMetallicRoughness"]:
            raise ValueError(f"Missing native diffuse texture in {row['id']}/{material['name']}")
    for record, (_, mesh) in zip(doc["meshes"], entries, strict=True):
        record["extras"] = {"sourceName": mesh["name"], "sourceObjectId": mesh["objectId"]}
    file = staging / row["file"]
    write_glb(file, doc, binary)
    row["sha256"] = sha256(file.read_bytes()).hexdigest()
    row["native"].update(
        meshes=[m["name"] for _, m in entries],
        triangles=sum(m["faces"] for _, m in entries),
        textureDescriptors=sorted(set(names.values())),
    )
    print("Packaged", row["id"], len(doc["meshes"]), len(doc["images"]), flush=True)


def build(rows, args, pak, steam_build):
    assets = {}
    needed = set()
    with ZipFile(pak / "resources.pak") as descriptors:
        for row in rows:
            template = row["native"]["template"]
            source = args.cache / "raw" / template / (template + ".glb")
            meta = read_json(source.with_suffix(".json"))
            if meta.get("transformValidation") != "passed" or meta["asset"] != template:
                raise ValueError(f"Invalid native transform for {template}")
            entries = choose_meshes(meta, row)
            names = texture_names_for(row, entries, meta, descriptors)
            assets[row["id"]] = (source, meta, entries, names)
            needed.update(names.values())
    textures = NativeTextures(pak, needed)
    output = args.data_root / "assets/customization/firearms-v1"
    output.mkdir(parents=True, exist_ok=True)
    # A sibling temporary directory allows atomic renames when the asset cache is on another drive.
    with tempfile.TemporaryDirectory(prefix="firearm-package-", dir=output.parent) as temporary:
        staging = Path(temporary)
        for row in rows:
            write_model(staging, row, *assets[row["id"]], textures)
        manifest = {
            "schema": "iron-hands-forge-firearms-v1", "version": 1,
            "sources": dict(steamBuild=steam_build, appearances=APPEARANCE, skins=SKINS,
                            classes=SKILLS, classArchive=args.astartes.name, equipment=EQUIPMENT,
                            geometryRegions=REGIONS, names=UI, english=ENGLISH),
            "firearms": rows,
        }
        metadata = staging / "manifest.json"
        metadata.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")
        for row in rows:
            os.replace(staging / row["file"], output / row["file"])
        os.replace(metadata, output / "manifest.json")


def cache_source(args, pak):
    steam_manifest = args.game.parent.parent / "appmanifest_2183900.acf"
    match = re.search(r'"buildid"\s+"(\d+)"', steam_manifest.read_text()) if steam_manifest.exists() else None
    steam_build = match.group(1) if match else None
    # The ZIP central directory contains CRCs for the actual template data. Its on-disk
    # update times catch a changed loose/replaced game pack as well as a Steam update.
    archives = [pak / "resources.pak", *sorted((pak / "default").glob("default_tpl_*.pak"))]
    identity = {
        "steamBuild": steam_build, "extractor": sha256(args.extractor.read_bytes()).hexdigest(),
        "archives": {p.name: [p.stat().st_size, p.stat().st_mtime_ns] for p in archives},
    }
    path = args.cache / "geometry-source.json"
    if path.is_file() and read_json(path) != identity:
        raise ValueError(f"Game archives or extractor changed. Supply a fresh preparation --cache for {args.game}.")
    path.write_text(json.dumps(identity, indent=2), encoding="utf8")
    return steam_build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("game", "astartes", "data-root", "cache", "extractor", "dotnet"):
        parser.add_argument("--" + arg, type=Path, required=True)
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--extract-only", action="store_true")
    args = parser.parse_args()
    pak = args.game / "client_pc/root/paks/client"
    args.cache.mkdir(exist_ok=True, parents=True)
    steam_build = cache_source(args, pak)
    rows = describe(pak, args.astartes)
    (args.cache / "candidates.json").write_text(json.dumps(rows, indent=2), encoding="utf8")
    extract_models({r["native"]["template"] for r in rows}, args)
    if not args.extract_only:
        build(rows, args, pak, steam_build)


if __name__ == "__main__":
    main()

