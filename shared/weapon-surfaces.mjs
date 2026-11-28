import {patterns, weapons} from './weapon-surface-regions.mjs';

const roles = ['armor', 'metal', 'leather'];

function fallbackRole(meshName, slot, weaponId, sourceMaterial) {
  if (slot === 'MELEE_WEAPON' && /power[_ -]?fist/i.test(weaponId) && /undersuit/i.test(sourceMaterial)) return 'matte_armor';
  const name = String(meshName || '').toLowerCase();
  if (/(?:^|[_ .-])(?:grip|handle|pommel_wrap|handle_wrap|hilt_wrap|wrapped_handle)(?:$|[_ .-])/.test(name)) {
    return slot === 'MELEE_WEAPON' ? 'leather' : 'armor';
  }
  if (/(?:^|[_ .-])(?:blade|barrel|bolt|rotor|cartridge|magazine|bayonet|chain|tooth\d*|tube|ring)(?:$|[_ .-])/.test(name)) return 'metal';
  return 'armor';
}

function indicesHash(indices, triangleCount) {
  let hash = 2166136261;
  for (let i = 0; i < triangleCount * 3; i++) {
    hash = Math.imul(hash ^ (indices ? indices[i] : i), 16777619);
  }
  return hash >>> 0;
}

// Runs address the native triangle order, before rebinding, mounting, or skinning.
export function weaponSurfaceRuns(weaponId, meshIndex, primitiveIndex, triangleCount, meshName = '', sourceIndices, slot, sourceMaterial = '') {
  if (!triangleCount) return [];
  const fallback = () => [[fallbackRole(meshName, slot, weaponId, sourceMaterial), 0, triangleCount]];
  const entry = weapons[weaponId]?.[meshIndex]?.[primitiveIndex];
  if (!entry) return fallback();
  const [patternId, expectedHash] = entry;
  if (sourceIndices !== undefined && indicesHash(sourceIndices, triangleCount) !== expectedHash) return fallback();
  const pattern = patterns[patternId];
  let first = 0;
  const runs = pattern.map(value => {
    const count = value < 0 ? -value : Math.floor(value / 3);
    const role = value < 0 ? 'matte_armor' : roles[value % 3];
    const run = [slot === 'FIREARM' && role === 'leather' ? 'armor' : role, first, count];
    first += count;
    return run;
  });
  return first === triangleCount ? runs : fallback();
}
