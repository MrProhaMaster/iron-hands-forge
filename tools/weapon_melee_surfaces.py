"""Native SM2 close-combat surface annotations for the offline palette bake.

Chart IDs address native vertex/UV seams on a particular primitive. Each table
was checked against that model's stock diffuse, mesh and TD *_spec metalness.
The long tubes marked matte are separate from their metal plugs. The data
uses no textures at runtime and requires no installed game to rebuild.
"""
import numpy as np

ARMOR, METAL, LEATHER, MATTE_ARMOR = range(4)

# (native mesh, native index hash, finish -> inclusive UV chart spans).
# Unlisted charts on a recognized hero mesh, cutter teeth and fasteners are bare metal.
SURFACES = {
    'chaos-chainsword': ('chainsword_base_geo', 587373555, {
        ARMOR: [
            (3, 3), (18, 18), (20, 20), (22, 27), (30, 30), (45, 47), (49, 49), (74, 76), (78, 78),
            (81, 81), (83, 87), (91, 92), (115, 116), (122, 122), (124, 124), (126, 127), (129, 130),
            (132, 132), (134, 134), (136, 136), (138, 138), (140, 147), (152, 153), (160, 161), (163, 163),
            (165, 165), (167, 167), (193, 193),
        ],
        LEATHER: [
            (118, 118),
        ],
    }),
    'chaos-combat_knife': ('knife_geom', 3664410449, {
        ARMOR: [
            (0, 1), (4, 4), (6, 6), (8, 9),
        ],
        LEATHER: [
            (5, 5),
        ],
    }),
    'chaos-power_axe': ('wpn_power_axe_01_chaos_10', 461885448, {
        ARMOR: [
            (0, 5), (44, 44), (46, 46), (52, 52), (54, 54), (99, 100), (105, 106), (115, 116), (133, 134),
            (141, 143), (146, 146), (149, 149), (151, 152), (154, 154), (158, 159), (161, 162), (164, 165),
            (167, 168), (170, 171), (173, 174), (192, 203), (205, 211), (214, 225), (227, 234), (237, 237),
            (253, 253),
        ],
        LEATHER: [
            (104, 104),
        ],
        MATTE_ARMOR: [
            (76, 77),
        ],
    }),
    'chaos-power_halberd': ('halberd', 2551635510, {
        ARMOR: [
            (148, 148), (154, 155), (158, 158), (164, 165), (179, 179), (182, 182), (188, 188), (191, 191),
            (218, 218), (220, 220), (222, 223), (226, 227), (254, 255), (272, 273), (276, 276), (296, 296),
        ],
        LEATHER: [
            (170, 170), (183, 183),
        ],
        MATTE_ARMOR: [
            (285, 286),
        ],
    }),
    'chaos-power_sword': ('base_01', 3751999993, {
        ARMOR: [
            (1, 1), (4, 4), (15, 15), (18, 19), (22, 22), (24, 25), (27, 31), (33, 35),
        ],
        LEATHER: [
            (0, 0),
        ],
    }),
    'chaos-thunder_hammer': ('hammer', 2654805291, {
        ARMOR: [
            (12, 13), (21, 21), (23, 24), (26, 26), (35, 35), (41, 42), (44, 45), (61, 66), (68, 68),
            (70, 70), (78, 78), (80, 80), (88, 89), (91, 91), (94, 94), (97, 97), (99, 99), (104, 106),
            (111, 111), (113, 113), (116, 116), (119, 119), (121, 122), (127, 127), (131, 131), (133, 135),
            (141, 141), (143, 143), (145, 145), (147, 149), (153, 153), (155, 155), (160, 162), (165, 165),
            (168, 168), (170, 171), (173, 174), (181, 181), (184, 185), (187, 191), (196, 196), (198, 198),
            (201, 201), (203, 203), (205, 205), (220, 220), (225, 225), (236, 239), (244, 245), (247, 247),
            (249, 250), (252, 253), (255, 255), (257, 260),
        ],
        LEATHER: [
            (71, 71),
        ],
        MATTE_ARMOR: [
            (67, 67),
        ],
    }),
    'chaos-thunder_hammer_one_handed': ('thunder_hammer_one_handed', 459935050, {
        ARMOR: [
            (1, 1), (4, 4), (22, 22), (27, 27), (30, 30), (33, 34), (40, 40), (45, 46), (55, 56), (65, 66),
            (71, 72), (80, 80),
        ],
        LEATHER: [
            (64, 64),
        ],
        MATTE_ARMOR: [
            (32, 32),
        ],
    }),
    'loyalist-chainsword': ('chainsword_base_geo', 3667646546, {
        ARMOR: [
            (0, 14), (18, 20), (22, 22), (32, 34), (36, 36), (39, 41), (44, 44), (46, 46), (51, 53),
            (57, 62), (64, 69), (72, 72), (74, 79), (81, 81), (83, 84), (86, 87), (89, 106), (110, 111),
            (113, 114), (116, 119), (121, 123),
        ],
        LEATHER: [
            (107, 108),
        ],
    }),
    'loyalist-combat_knife': ('knife_geom', 4208220117, {
        ARMOR: [
            (0, 0), (2, 5),
        ],
        LEATHER: [
            (1, 1),
        ],
    }),
    'loyalist-power_axe': ('base_01', 1098116659, {
        ARMOR: [
            (0, 1), (4, 5), (10, 11), (22, 23), (26, 27), (32, 35), (37, 38), (40, 41), (45, 46), (49, 51),
            (56, 59), (64, 64), (66, 67), (72, 76), (87, 87), (93, 93), (95, 95), (100, 100), (107, 107),
        ],
        LEATHER: [
            (112, 112),
        ],
        MATTE_ARMOR: [
            (24, 25),
        ],
    }),
    'loyalist-power_halberd': ('halberd', 3382464511, {
        ARMOR: [
            (2, 2), (4, 8), (13, 14), (19, 20), (22, 22), (24, 44), (46, 48), (51, 52), (57, 58), (60, 61),
            (63, 64), (67, 67), (69, 74), (87, 87), (92, 93), (107, 107), (110, 119), (121, 137),
            (139, 139), (141, 142), (144, 144), (157, 157), (186, 187), (194, 197), (200, 200), (203, 204),
            (218, 218), (229, 229), (233, 233), (239, 239), (241, 241), (243, 244), (247, 248), (253, 258),
            (265, 266), (273, 273), (275, 282), (285, 285), (287, 289), (291, 291), (295, 296), (298, 298),
            (301, 301), (303, 303), (308, 308), (311, 312), (316, 317), (319, 319), (321, 322), (337, 337),
            (353, 353),
        ],
        LEATHER: [
            (237, 238),
        ],
        MATTE_ARMOR: [
            (212, 213),
        ],
    }),
    'loyalist-power_sword': ('object0012', 3922555139, {
        ARMOR: [
            (0, 4), (7, 7), (9, 11), (13, 13), (16, 16), (18, 18), (23, 23), (27, 27), (35, 35), (37, 39),
            (42, 42), (49, 49), (54, 54), (57, 57), (62, 62),
        ],
        LEATHER: [
            (6, 6), (45, 46),
        ],
    }),
    'loyalist-thunder_hammer': ('hammer', 651538071, {
        ARMOR: [
            (14, 14), (16, 17), (25, 25), (29, 29), (38, 38), (40, 40), (42, 43), (48, 48), (52, 55),
            (57, 57), (59, 59), (61, 61), (89, 89), (91, 91), (93, 93), (105, 106), (108, 108), (110, 112),
            (115, 115), (120, 123), (154, 154), (158, 158),
        ],
        LEATHER: [
            (11, 11),
        ],
        MATTE_ARMOR: [
            (24, 24),
        ],
    }),
    'loyalist-thunder_hammer_one_handed': ('thunder_hammer_one_handed', 3577369047, {
        ARMOR: [
            (1, 1), (3, 3), (9, 9), (13, 13), (56, 57), (63, 64), (73, 74), (82, 83), (99, 99), (123, 123),
            (127, 127), (182, 182), (184, 184),
        ],
        LEATHER: [
            (38, 38),
        ],
        MATTE_ARMOR: [
            (90, 93),
        ],
    }),
}

# On the stock knife the ferrule and wrap share one UV chart. The boundary follows
# the diffuse and metalness change on the end of the handle. These native face
# spans are protected by the same topology fingerprint as the chart table.
KNIFE_FERRULE = [
    (142, 217), (223, 244), (273, 279), (287, 289), (318, 331), (333, 344), (372, 378), (406, 413),
    (415, 417), (436, 452), (454, 459), (461, 461), (473, 476), (478, 478), (503, 510), (534, 546),
    (580, 582), (1738, 1854),
]


def native_melee_roles(family, faction, mesh, material, triangles, connected_faces, index_hash):
    """Return an authored chart classification, or None for an unfamiliar source geometry."""
    record = SURFACES.get(f"{faction}-{family}")
    if record is None:
        return None
    if ((family == "chainsword" and mesh.removeprefix("tooth").lstrip("_").isdigit() and mesh.startswith("tooth"))
        or (family == "power_axe" and mesh.startswith("chain_") and mesh[6:].isdigit())
        or (family == "thunder_hammer" and mesh == "bolts_geom")):
        return np.full(len(triangles), METAL, dtype=np.uint8)
    source_mesh, fingerprint, regions = record
    if mesh.lower() != source_mesh or index_hash(triangles) != fingerprint:
        return None
    charts = connected_faces(triangles)
    by_chart = np.full(int(charts.max()) + 1, METAL, dtype=np.uint8)
    for role, spans in regions.items():
        for first, last in spans:
            by_chart[first:last+1] = role
    roles = by_chart[charts]
    if faction == "loyalist" and family == "combat_knife":
        for first, last in KNIFE_FERRULE:
            roles[first:last+1] = ARMOR
    return roles
