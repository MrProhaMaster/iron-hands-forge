import {Buffer} from 'node:buffer';
import {readGraftAccessor} from './cross-class-graft.mjs';
import {resolveWeaponAppearance} from './weapon-appearance.mjs';
import {weaponSurfaceRuns} from './weapon-surfaces.mjs';

// A role may cover several nonadjacent ranges of the original triangle list.
// Keep the original shared vertex, morph and skin accessors for every material.
export function partitionWeaponIndices(sourceIndices, runs, triangleCount) {
  const byRole = new Map();
  let covered = 0;
  for (const [role, start, count] of runs) {
    if (!['armor', 'metal', 'leather', 'matte_armor'].includes(role) || start !== covered ||
        !Number.isSafeInteger(count) || count < 1 || start + count > triangleCount) {
      throw Error('Invalid weapon surface range');
    }
    if (!byRole.has(role)) byRole.set(role, []);
    byRole.get(role).push([start * 3, count * 3]);
    covered += count;
  }
  if (covered !== triangleCount || !byRole.size) throw Error('Incomplete weapon surface coverage');
  if (byRole.size === 1) return [{role: byRole.keys().next().value}];

  return [...byRole].map(([role, ranges]) => {
    const indices = [];
    for (const [first, count] of ranges) {
      for (let i = first; i < first + count; i++) {
        indices.push(sourceIndices ? sourceIndices[i] : i);
      }
    }
    return {role, indices};
  });
}

export function createWeaponPrimitiveWriter({output, source, weapon, kind, soldier, linear, addView, remapAccessor}) {
  const materials = new Map();
  function materialFor(role) {
    if (!materials.has(role)) {
      const look = resolveWeaponAppearance(soldier, role);
      const material = {
        name: 'Forge weapon / ' + role,
        pbrMetallicRoughness: {
          baseColorFactor: [...linear(look.color), 1],
          metallicFactor: look.metallic,
          roughnessFactor: look.roughness,
        },
        extras: {[kind.marker]: weapon.id, forgeWeaponRole: role},
      };
      materials.set(role, output.materials.push(material) - 1);
    }
    return materials.get(role);
  }

  function writeIndices(indices) {
    let min = Infinity, max = -Infinity;
    for (const index of indices) {
      min = Math.min(min, index);
      max = Math.max(max, index);
    }
    // glTF reserves each component type's highest representable index.
    const size = max < 65535 ? 2 : 4;
    const bytes = Buffer.allocUnsafe(indices.length * size);
    for (let i = 0; i < indices.length; i++) bytes.writeUIntLE(indices[i], i * size, size);
    return output.accessors.push({
      type: 'SCALAR', count: indices.length, componentType: size === 2 ? 5123 : 5125,
      min: [min], max: [max], bufferView: addView(bytes, 34963),
    }) - 1;
  }

  return function writeWeaponPrimitive(meshIndex, primitiveIndex, fitted) {
    const mesh = source.json.meshes[meshIndex];
    const original = mesh.primitives[primitiveIndex];
    const count = source.json.accessors[original.indices ?? original.attributes.POSITION].count;
    if ((original.mode ?? 4) !== 4 || count % 3 !== 0) throw Error('Unsupported weapon primitive: ' + weapon.id);
    let sourceIndices = null;
    if (original.indices !== undefined) {
      const accessor = readGraftAccessor(source.json, source.bin, original.indices);
      sourceIndices = Uint32Array.from({length: count}, (_, index) => accessor.read(index, 0));
    }
    const sourceMaterial = source.json.materials?.[original.material]?.name;
    const runs = weaponSurfaceRuns(weapon.id, meshIndex, primitiveIndex, count / 3, mesh.name, sourceIndices, kind.slot, sourceMaterial);
    return partitionWeaponIndices(sourceIndices, runs, count / 3).map(({role, indices}) => {
      const primitive = {...fitted, material: materialFor(role)};
      if (indices) primitive.indices = writeIndices(indices);
      else if (fitted.indices !== undefined) primitive.indices = remapAccessor(fitted.indices);
      return primitive;
    });
  };
}
