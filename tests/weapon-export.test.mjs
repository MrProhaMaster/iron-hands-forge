import assert from 'node:assert/strict';
import test from 'node:test';
import {createWeaponPrimitiveWriter, partitionWeaponIndices} from '../shared/weapon-export.mjs';

test('material groups preserve triangle winding and all vertices on indexed and unindexed weapons', () => {
  const indices = Uint16Array.of(5, 1, 7, 4, 2, 1, 6, 3, 8);
  const runs = [['metal', 0, 1], ['leather', 1, 1], ['metal', 2, 1]];
  assert.deepEqual(partitionWeaponIndices(indices, runs, 3), [
    {role: 'metal', indices: [5, 1, 7, 6, 3, 8]}, {role: 'leather', indices: [4, 2, 1]},
  ]);
  assert.deepEqual(partitionWeaponIndices(null, runs, 3), [
    {role: 'metal', indices: [0, 1, 2, 6, 7, 8]}, {role: 'leather', indices: [3, 4, 5]},
  ]);
  assert.deepEqual(partitionWeaponIndices(indices, [['armor', 0, 3]], 3), [{role: 'armor'}]);
  assert.throws(() => partitionWeaponIndices(indices, runs.slice(0, 2), 3), /Incomplete/);
  assert.throws(() => partitionWeaponIndices(indices, [['armor', 0, 2], ['metal', 1, 1]], 3), /Invalid/);
});

test('an unlisted grip gets leather only when exported as a melee weapon', () => {
  const source = {
    json: {meshes: [{name:'handle_grip', primitives:[{attributes:{POSITION:0}}]}], accessors:[{count:3}]},
  };
  for (const slot of ['FIREARM','MELEE_WEAPON']) {
    const output = {materials:[]};
    const kind = {slot, marker:slot === 'FIREARM' ? 'forgeFirearm' : 'forgeMeleeWeapon'};
    const write = createWeaponPrimitiveWriter({output, source, weapon:{id:'unlisted-fixture'},
      kind, soldier:{}, linear:() => [0,0,0]});
    const [p] = write(0,0,{attributes:{POSITION:0}});
    assert.equal(output.materials.length, 1);
    const material = output.materials[p.material];
    if (slot === 'FIREARM') assert.ok(['armor','metal'].includes(material.extras.forgeWeaponRole));
    else assert.equal(material.extras.forgeWeaponRole,'leather');
  }
});
