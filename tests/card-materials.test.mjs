import test from 'node:test';
import assert from 'node:assert/strict';
import {cardMaterialRole,renderCard} from '../scripts/card-raster.mjs';

test('SM2 visor atlas can contain armour, hardware and separate lens inserts',()=>{
  const material='default_ch_challenge_mode_rewards_helmet_visor_01';
  for(const name of ['helmet_challenge_01','helmet_challenge_01_bionic_01','helmet_challenge_01_tubes_01']){
    assert.equal(cardMaterialRole({name,material}),'armor');
  }
  assert.equal(cardMaterialRole({name:'helmet_challenge_01_lenses',material}),'lenses');
  assert.equal(cardMaterialRole({name:'helmet_challenge_01_visor_glass',material:'glass2_ch_challenge_mode_rewards_helmet_visor_01'}),'glass');
});

test('Custom STL optical metadata preserves the yellow lamp and green visor in the PNG',()=>{
  const surface={
    name:'Helmet',material:'M_Recessed',role:'lenses',
    position:new Float32Array([-1,-1,0, 1,-1,0, 0,1,0]),
    normal:new Float32Array([0,0,1, 0,0,1, 0,0,1]),
    indices:new Uint16Array([0,1,2]),
  };
  for(const [opticalColor,matches] of [
    ['red',(r,g,b)=>r>2*g&&r>2*b],
    ['yellow',(r,g,b)=>r>g&&g>2*b],
    ['green',(r,g,b)=>g>2*r&&g>b],
  ]){
    const png=renderCard([{...surface,opticalColor}],'HELMET','');
    const table=png.indexOf('PLTE');
    assert.ok(table>=0);
    // Entry 0 is the transparent background. This flat test face uses a single hue.
    const [r,g,b]=png.subarray(table+7,table+10);
    assert.ok(matches(r,g,b),opticalColor+' produced '+[r,g,b]);
  }
});
