import test from 'node:test';
import assert from 'node:assert/strict';
import {configureChaosBulwarkShield,isShieldOption,isNoShieldOption,restoreShieldSelection} from '../shared/shield-options.mjs';
import {restoreFactionOutfit,validateFactionOutfit} from '../shared/faction-outfit.mjs';
import {bodyFrameTemplate} from '../shared/body-frame-template.mjs';

const ship = {id:'vanity_ch_tank_common_01',sourceAsset:'astartes_combat_shield',resolvedObjectIds:[58],meshes:['combat_shield_chaos'],geometryAvailable:true};
const makeEmpty = (id,extra) => ({id,resolvedObjectIds:[],meshes:[],geometryAvailable:true,resolutionStatus:'empty',...extra});
const duplicate=makeEmpty('astartes:vanity_tank_no_shield:10000000',{sourceClassId:'PVE_PVP_SOLDIER',sourceOptionId:'vanity_tank_no_shield'});
const noShield=makeEmpty('astartes:vanity_tank_no_shield:20000000',{sourceClassId:'PVE_PVP_TANK',sourceOptionId:'vanity_tank_no_shield'});
const other=makeEmpty('astartes:vanity_empty_indiv_common:a0000000');
function frame(id='CHAOS_PVE_PVP_TANK') {
 return structuredClone({id,available:true,faction:'chaos',initialSelection:{VANITY:ship.id},slots:[{id:'VANITY',options:[ship,duplicate,noShield,other]}]});
}
test('Chaos Bulwark starts with the single named no-shield option',()=>{
 const c=frame();
 configureChaosBulwarkShield(c);
 assert.deepEqual(c.slots[0].options.map(o=>o.id),[noShield.id,ship.id]);
 assert.equal(bodyFrameTemplate(c,{}).selection.VANITY,noShield.id);
 const marine={selection:{VANITY:other.id},appearance:{parts:{VANITY:{color:'#000000'}}}};
 assert(restoreFactionOutfit(marine,c));assert.deepEqual(marine.selection,{VANITY:noShield.id});
 marine.selection.VANITY=duplicate.id;validateFactionOutfit(marine,c);
 assert.equal(marine.selection.VANITY,noShield.id);
 marine.selection.VANITY=ship.id;assert(!restoreShieldSelection(marine,c));assert.equal(marine.selection.VANITY,ship.id);
 assert.throws(()=>validateFactionOutfit({selection:{VANITY:'unregistered'}},c),/unavailable/);
});
test('other frames and slots retain their empty choices',()=>{
 for (const id of ['CHAOS_PVE_PVP_ENGINEER','PVE_PVP_TANK']){
  const c=frame(id),original=structuredClone(c);
  configureChaosBulwarkShield(c);assert.deepEqual(c,original);
 }
 const c=frame();c.slots[0].id='COAT';const original=structuredClone(c);configureChaosBulwarkShield(c);assert.deepEqual(c,original);
});
test('shield equipment is identified by the actual source actor, including Chaos relic',()=>{
 assert(isShieldOption(ship));assert(isShieldOption({...ship,meshes:['chaos_relic']}));
 assert(isNoShieldOption(noShield));assert(!isShieldOption(noShield));
 assert(!isShieldOption({meshes:['shoulder_R_poncho_challenge_01_shield'],sourceAsset:'astartes_cc_sm_constructor_soldier',resolvedObjectIds:[10]}));
 assert(!isShieldOption({...ship,geometryAvailable:false}));
});
