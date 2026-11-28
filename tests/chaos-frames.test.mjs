import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createAstartesFixture,fixtureGLB} from './fixtures/astartes-library.mjs';
import chaos from '../shared/chaos-library.cjs';
import {augmentCustomizationRegistry} from '../shared/customization-catalog.mjs';
import {restoreFactionOutfit,validateFactionOutfit} from '../shared/faction-outfit.mjs';
import {classifyMaterialRole} from '../shared/appearance.mjs';
import {buildRecipe} from '../tools/build_from_recipe.mjs';

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-factions-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const f=createAstartesFixture(root);
 const dir=path.join(root,chaos.DIRECTORY);fs.mkdirSync(dir,{recursive:true});
 const model=fixtureGLB('chaos_native_plate',23),tpl='cc_ch_constructor_engineer',id='CHAOS_PVE_PVP_ENGINEER';
 const glb=path.join(dir,tpl+'.glb'),metadata=path.join(dir,tpl+'.json');
 fs.writeFileSync(glb,model.bytes);fs.writeFileSync(metadata,JSON.stringify(model.metadata));
 const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
 const asset={asset:tpl,transformValidation:'passed',restSkinValidation:'passed',weightPackingValidation:'passed',skinProfileWeldValidation:'passed',glbSha256:hash(glb),metadataSha256:hash(metadata)};
 // Engineer region IDs are shared across the two teams even though their plates differ.
 const option={...f.registry.classes[0].slots[0].options[0],id:'chest_engineer_common_01',sourceTeam:'CHAOS',meshes:['chaos_native_plate'],resolvedMeshes:['chaos_native_plate'],resolvedObjectIds:[23]};
 const frame={id,label:'Chaos Engineer',tpl,sourceTeam:'CHAOS',available:true,slots:[{id:'CHEST',options:[option]}],initialSelection:{CHEST:option.id}};
 fs.writeFileSync(path.join(dir,'catalog.json'),JSON.stringify({schema:'iron-hands-forge-chaos-v1',assets:[asset],classes:[frame]}));
 return {f,frame,root,glb};
}

test('native Chaos export uses its exact template and own object IDs, and rejects a Loyalist donor',async t=>{
 const {f,frame,root,glb}=fixture(t),recipe=f.recipe(frame.id,frame.initialSelection);
 const result=await buildRecipe(recipe,{dataRoot:root,out:path.join(root,'export')});
 const b=fs.readFileSync(path.join(root,'export',result.files[0].file)),doc=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));
 assert.deepEqual(doc.meshes.map(m=>m.name),['chaos_native_plate']);
 assert.equal(doc.asset.extras.sourceAsset,frame.tpl);
 await assert.rejects(()=>buildRecipe(f.recipe(frame.id,{CHEST:'chest_soldier_common_01'}),{dataRoot:root,out:path.join(root,'invalid')}),/Unknown armour option/i);
 const content=fs.readFileSync(glb);content[content.length-1]^=1;fs.writeFileSync(glb,content);
 assert.throws(()=>chaos.loadChaosLibrary(root),/checksum/i);
});

test('old mixed codes reset only known retired slots; shared Astartes equipment survives',()=>{
 const mod=id=>({id:'astartes:'+id,meshes:[id],resolvedObjectIds:[2],forgeAstartes:{modelId:'test'}});
 const brass=mod('helmet_ch_tank'),hood=mod('accessory_ch_hood');
 const loyal={id:'L',tpl:'cc_sm_constructor_soldier',available:true,slots:[{id:'HELMET',options:[mod('helmet_soldier'),brass]},{id:'MODDED_SLOT_1',options:[hood]}],initialSelection:{HELMET:'astartes:helmet_soldier',MODDED_SLOT_1:hood.id}};
 const heretic={...structuredClone(loyal),id:'CHAOS_PVE_PVP_SOLDIER',sourceTeam:'CHAOS',tpl:'cc_ch_constructor_soldier',initialSelection:{...loyal.initialSelection,HELMET:brass.id}};
 const [l,c]=augmentCustomizationRegistry({classes:[loyal,heretic]}).classes;
 const old={selection:{HELMET:brass.id,MODDED_SLOT_1:hood.id},appearance:{parts:{HELMET:{metallic:true},MODDED_SLOT_1:{metallic:true}}}};
 assert.throws(()=>validateFactionOutfit(old,l),/unavailable/);
 assert(restoreFactionOutfit(old,l));assert.deepEqual(old.selection,loyal.initialSelection);
 assert.deepEqual(Object.keys(old.appearance.parts),['MODDED_SLOT_1']);
 assert.equal(restoreFactionOutfit({selection:{...c.initialSelection}},c),false);
 assert.throws(()=>validateFactionOutfit({selection:{HELMET:'invented'}},c),/unavailable/);
 assert.throws(()=>validateFactionOutfit({selection:c.initialSelection,appearance:{decals:{LEFT_PAULDRON:{id:'iron_hands'}}}},c),/heraldry/i);
});

test('Chaos arm plates keep armour paint when a name contains a Loyalist silver gauntlet ID',()=>{
 assert.equal(classifyMaterialRole('default_ch_chaos_soldier_arms_01','ch_soldier_hand_L_01'),'armor');
 assert.equal(classifyMaterialRole('default_ch_chaos_soldier_arms_01','ch_soldier_arm_R_02'),'armor');
 assert.equal(classifyMaterialRole('default_armour','soldier_hand_L_01'),'metal');
});
