import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyArmourPart, isArmourPartForFaction} from '../shared/armour-factions.mjs';
import {excludeNamedParts, partNameExclusion} from '../shared/part-exclusions.mjs';

test('the same native Engineer region ID is classified by its originating team', () => {
 const id = 'helmet_engineer_common_01';
 for (const team of ['LOYALIST', 'CHAOS']) {
  assert.equal(classifyArmourPart({id, sourceTeam:team}, 'HELMET'), team.toLowerCase());
  assert.equal(classifyArmourPart({id, sourcePath:'appearancesByTeams.' + team + '.customizationPresets.PVE_PVP_ENGINEER'}, 'HELMET'), team.toLowerCase());
 }
});

test('Astartes menu sharing does not give both armies the other army’s wargear', () => {
 const region = sourceOptionId => ({id:'astartes:' + sourceOptionId + ':12345678', sourceOptionId, sourceTeams:['LOYALIST', 'CHAOS']});
 for (const id of ['helmet_alpha_legion_hydra','head_imurah','vanity_sniper_relic_01_emperors_children','chest_ch_soldier_common_01']) {
  assert.equal(classifyArmourPart(region(id), 'HELMET'), 'chaos');
 }
 const part = region('accessory_ch_raider_helmet');
 assert(isArmourPartForFaction(part, 'MODDED_SLOT_1', 'loyalist'));
 assert(isArmourPartForFaction(part, 'MODDED_SLOT_1', 'chaos'));
 assert.equal(classifyArmourPart({id:'accessory_ch_raider_helmet'}, 'MODDED_SLOT_1'), 'chaos');
 assert.equal(classifyArmourPart(region('backpack_top_banner_ultramarines'), 'VANITY_2'), 'loyalist');
 assert.equal(classifyArmourPart(region('helmet_chaplain_02'), 'HELMET'), 'loyalist');
 assert.equal(classifyArmourPart({id:'forge:none:CHEST'}, 'CHEST'), 'shared');
});

test('the main Chaos plate of a renamed Astartes donor is distinguished from borrowed trim', () => {
 assert.equal(classifyArmourPart({id:'astartes:helmet_mark3:721a7fb5', sourceMeshes:['ch_support_helmet_01_grp']}, 'HELMET'), 'chaos');
 assert.equal(classifyArmourPart({id:'astartes:helmet_asmodai:320f435d', sourceMeshes:['ch_support_helmet_03_tubes_01','helmet_challenge_03_alt_grp']}, 'HELMET'), 'loyalist');
});

test('requested helmet and cross-team masks are retired under native, cross-class, or scoped Astartes IDs', () => {
 assert(partNameExclusion({id:'helmet_custom_champion_support_hidden', label:'Variant 36'}));
 assert(partNameExclusion({id:'forge:PVE_PVP_SNIPER:helmet_custom_champion_support_hidden', label:'Old option'}));
 assert(partNameExclusion({id:'astartes:chest_all_hidden:525017a0', label:'Old option'}));
 assert.equal(partNameExclusion({id:'helmet_custom_champion_white_scar_01'}), null);
});


test('restoring a removed helmet has an exact retired ID and a selectable slot default', () => {
 const hidden = 'helmet_custom_champion_support_hidden', alias = 'forge:PVE_PVP_TANK:'+hidden;
 const frame = {initialSelection:{HELMET:hidden}, slots:[{id:'HELMET', retiredFactionIds:['old-chaos-id'], options:[{id:hidden}, {id:alias}]}]};
 excludeNamedParts({classes:[frame]});
 assert.deepEqual(frame.slots[0].retiredFactionIds, ['old-chaos-id', hidden, alias]);
 assert.equal(frame.initialSelection.HELMET, 'forge:none:HELMET');
 assert(frame.slots[0].options.some(option => option.id === frame.initialSelection.HELMET));
});
