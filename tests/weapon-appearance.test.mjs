import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAppearance} from '../shared/appearance.mjs';
import {resolveWeaponAppearance} from '../shared/weapon-appearance.mjs';

test('weapon housing follows global marine paint and finish, including imported recipes', () => {
  const marine = {paint:{armor:'#32529B', metal:'#D7B86D'}, appearance:{
    finish:{metallic:true, roughness:.28}, parts:{CHEST:{armor:'#FEA304'}}
  }};
  assert.deepEqual(resolveWeaponAppearance(marine, 'armor'), resolveAppearance(marine, '', 'armor'));
  assert.deepEqual(resolveWeaponAppearance(marine, 'metal'), resolveAppearance(marine, '', 'metal'));
});

test('power fist flexible surfaces track the armour colour with a fixed matte finish', () => {
  for (const color of ['#1D3449', '#CA463F']) {
    const marine = {paint:{armor:color}, appearance:{finish:{metallic:true, roughness:.1}}};
    const shell = resolveWeaponAppearance(marine, 'armor');
    const flexible = resolveWeaponAppearance(marine, 'matte_armor');
    assert.equal(shell.metallic, 1);
    assert.equal(flexible.color, shell.color);
    assert.equal(flexible.metallic, 0);
    assert.equal(flexible.roughness, .90);
  }
});

test('matching armour and metal paints resolve to contrasting steel while the grip stays leather', () => {
  const dark = {paint:{armor:'#20252A', metal:'#20252A'}};
  const light = {paint:{armor:'#EEEEEE', metal:'#EEEEEE'}};
  const darkAccent = resolveWeaponAppearance(dark, 'metal');
  const lightAccent = resolveWeaponAppearance(light, 'metal');
  assert.equal(darkAccent.color, '#BDC6CF');
  assert.equal(lightAccent.color, '#485360');
  assert.ok(darkAccent.metallic > .8 && lightAccent.metallic > .8);
  assert.deepEqual(resolveWeaponAppearance(light, 'leather'), resolveWeaponAppearance(dark, 'leather'));
  assert.equal(resolveWeaponAppearance(light, 'leather').metallic, 0);
});
