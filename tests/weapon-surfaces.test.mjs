import test from 'node:test';
import assert from 'node:assert/strict';
import {weaponSurfaceRuns} from '../shared/weapon-surfaces.mjs';

test('native chainsword surface runs cover every triangle exactly once', () => {
  const count=10326;
  const runs=weaponSurfaceRuns('loyalist-chainsword',0,0,count);
  assert.deepEqual(new Set(runs.map(run=>run[0])),new Set(['armor','metal','leather']));
  let cursor=0;
  for (const [,start,length] of runs) {
    assert.equal(start,cursor);
    assert.ok(length>0);
    cursor+=length;
  }
  assert.equal(cursor,count);
});

test('unknown or revised mesh topology falls back to a named solid surface', () => {
  assert.deepEqual(weaponSurfaceRuns('mod-weapon',0,0,3,'handle_01',undefined,'MELEE_WEAPON'),[['leather',0,3]]);
  assert.deepEqual(weaponSurfaceRuns('mod-weapon',0,0,3,'handle_01',undefined,'FIREARM'),[['armor',0,3]]);
  assert.deepEqual(weaponSurfaceRuns('mod-weapon',0,0,3,'handle_01'),[['armor',0,3]]);
  assert.deepEqual(weaponSurfaceRuns('loyalist-arifle_bolt_rifle',0,0,3,'grip_01',new Uint16Array(9),'FIREARM'),[['armor',0,3]]);
  assert.deepEqual(weaponSurfaceRuns('mod-weapon',0,0,2,'handguard'),[['armor',0,2]]);
  assert.deepEqual(weaponSurfaceRuns('loyalist-chainsword',0,0,2,'blade'),[['metal',0,2]]);
  // Right number of indices but different triangle order also avoids using the old mask.
  assert.deepEqual(weaponSurfaceRuns('loyalist-chainsword',0,0,10326,'body',new Uint16Array(10326*3)),
    [['armor',0,10326]]);
});

test('native firearm grip pads, hoses and adjoining metal hardware use distinct finishes', () => {
  // Samples are native triangle indices on the original unmounted meshes.
  const samples = [
    ['loyalist-arifle_bolt_rifle', 2, 7709, 3354, 'matte_armor', 'rear grip pad'],
    ['loyalist-arifle_bolt_rifle', 2, 7709, 3112, 'metal', 'trigger bow'],
    ['loyalist-arifle_bolt_rifle', 2, 7709, 2994, 'armor', 'receiver plate'],
    ['loyalist-arifle_bolt_rifle', 5, 4144, 2161, 'matte_armor', 'ribbed handguard'],
    ['chaos-hwpn_support_heavy_bolter', 5, 7711, 3193, 'matte_armor', 'carry handle'],
    ['chaos-hwpn_support_heavy_bolter', 5, 7711, 7034, 'metal', 'carry handle bracket'],
    ['chaos-hwpn_support_heavy_bolter', 4, 12962, 10566, 'matte_armor', 'rear wrap'],
    ['chaos-hwpn_support_heavy_bolter', 4, 12962, 8184, 'metal', 'chain link'],
    ['chaos-hwpn_support_heavy_meltagun', 0, 18224, 9691, 'matte_armor', 'flexible hose'],
    ['chaos-hwpn_support_heavy_meltagun', 0, 18224, 608, 'metal', 'hose ferrule'],
  ];
  for (const [id, mesh, count, face, expected, label] of samples) {
    const runs = weaponSurfaceRuns(id, mesh, 0, count);
    const sample = runs.find(([, first, length]) => face >= first && face < first + length);
    assert.equal(sample?.[0], expected, id + ' ' + label);
  }
});

test('both powered gloves have painted plates, steel and matte flex surfaces', () => {
  for (const [id, count, expected] of [
    ['loyalist-power_fist',13908,[4869,3856,5183]],
    ['chaos-power_fist',20506,[5895,9538,5073]],
  ]) {
    const result=weaponSurfaceRuns(id,0,0,count);
    const counts={armor:0,metal:0,matte_armor:0};
    for (const [role,,length] of result) counts[role]+=length;
    assert.deepEqual(Object.values(counts),expected);
    assert.deepEqual(weaponSurfaceRuns(id,1,0,3021),[['matte_armor',0,3021]]);
    // Different offline revision: the game names the shell and sleeve alike.
    assert.deepEqual(weaponSurfaceRuns(id,1,0,3,'powerfist_01',null,'MELEE_WEAPON','default_ch_undersuit_v2'),[['matte_armor',0,3]]);
    assert.deepEqual(weaponSurfaceRuns(id,0,0,3,'powerfist_01',null,'MELEE_WEAPON','default_ch_powerfist_01'),[['armor',0,3]]);
  }
});
