"""Map native SM2 firearm UV charts and mixed-chart faces to flat Forge finishes.

The annotations are keyed by faction and original mesh/material identity. Each
row also records the diffuse atlas used to inspect the weapon. Authoring used
the matching SM2 specular map and the assembled model to distinguish the
painted case, metal hardware, hand pads and flexible conduits. Energy effect
meshes without a specular map have a single neutral finish. The offline bake
requires only these annotations and the installed Forge GLBs.
"""
from functools import lru_cache
import json
from pathlib import Path

import numpy as np

ARMOR, METAL, MATTE_ARMOR = 0, 1, 3


@lru_cache(maxsize=1)
def _catalogue():
    path = Path(__file__).with_name("weapon-firearm-charts.json")
    models = json.loads(path.read_text(encoding="utf-8"))
    return {
        (model, row["mesh"], row["material"], row["hash"]): row
        for model, primitives in models.items()
        for row in primitives
    }


def _set_ranges(array, ranges, role):
    for first, last in ranges:
        array[first:last + 1] = role


def native_firearm_roles(family, faction, mesh, material, triangles, connected_faces, index_hash):
    key = (f"{faction}-{family}", mesh, material, index_hash(triangles))
    row = _catalogue().get(key)
    if row is None:
        return None

    charts = connected_faces(triangles)
    if charts.max() + 1 != row["charts"] or len(triangles) != row["faces"]:
        return None

    finishes = np.full(row["charts"], ARMOR, dtype=np.uint8)
    _set_ranges(finishes, row["metal"], METAL)
    _set_ranges(finishes, row["matte"], MATTE_ARMOR)
    roles = finishes[charts]
    # A single native chart can cover a grip and trigger guard, a ferrule or
    # part of the casing. These inclusive face ranges preserve the boundary.
    for role, ranges in zip((ARMOR, METAL, MATTE_ARMOR), row["overrides"]):
        _set_ranges(roles, ranges, role)
    return roles
