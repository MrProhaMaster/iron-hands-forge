import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {equipmentForMotion,firearmEquipment,loadWeaponLibrary,resolveEquippedWeapon} from '../shared/weapon-library.mjs';
import {equipWeaponModel} from '../shared/weapon-graft.mjs';
import {fixtureGLB} from './fixtures/astartes-library.mjs';

const frame={id:'CHAOS_PVE_PVP_SOLDIER',faction:'chaos',available:true};
const gun={id:'chaos-bolt_pistol',label:'Bolt pistol',family:'bolt_pistol',faction:'chaos',classIds:[frame.id],file:'pistol.glb',socket:'Gun_pose'};
const motion={stance:'armed',firearm:gun.id};

test('the firearm list requires the selected faction model, both grips and their matching revision',t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'forge-firearm-test-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const directory=path.join(folder,firearmEquipment.directory);
 const animations=path.join(folder,'assets/animations');
 fs.mkdirSync(directory,{recursive:true});fs.mkdirSync(animations,{recursive:true});
 const bytes=fixtureGLB('pistol preview',12).bytes;
 const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 fs.writeFileSync(path.join(directory,gun.file),bytes);
 fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify({schema:firearmEquipment.schema,version:1,firearms:[{...gun,sha256}]}));
 const config={firearmCarry:{revision:'test-v2',clips:{walk:{output:'walk.json'},run:{output:'run.json'}}}};
 const load=()=>loadWeaponLibrary(folder,config,firearmEquipment).weapons;
 function clip(gait,id,revision){
  fs.writeFileSync(path.join(animations,gait+'.json'),JSON.stringify({times:[0,1],frameCount:2,channels:[{name:'HANDR'}],firearmGrips:{[id]:{profile:'rifle',poseKey:'sample'}},firearmHolds:{sample:{joints:{}}},firearmCarryRevision:revision}));
 }
 clip('walk',gun.id,'test-v2');
 assert.deepEqual(load(),[]);
 clip('run','loyalist-bolt_pistol','test-v2');
 assert.deepEqual(load(),[]);
 clip('run',gun.id,'outdated');
 assert.deepEqual(load(),[]);
 clip('run',gun.id,'test-v2');
 const available=load();
 config.firearmCarry.revision='changed';
 assert.deepEqual(load(),[]);
 config.firearmCarry.revision='test-v2';
 assert.equal(load().length,1);
 assert.equal(resolveEquippedWeapon(available,frame,motion).id,gun.id);
 assert.throws(()=>resolveEquippedWeapon(available,{...frame,faction:'loyalist'},motion),/unavailable/);
 assert.throws(()=>resolveEquippedWeapon(available,{...frame,id:'CHAOS_PVE_PVP_SUPPORT'},motion),/unavailable/);
 assert.equal(equipmentForMotion({stance:'armed'}),null);
 assert.equal(resolveEquippedWeapon([],frame,{stance:'armed'}),null);
 fs.writeFileSync(path.join(directory,gun.file),bytes.subarray(0,42));
 assert.deepEqual(load(),[]);
});

test('firearm geometry follows the selected source socket and retains its native transform',()=>{
 const body=fixtureGLB('body',1),donor=fixtureGLB('pistol',2);
 const index=body.doc.nodes.push({name:'Gun_pose'})-1;
 (body.doc.nodes[0].children??=[]).push(index);
 const binary=asset=>asset.bytes.subarray(28+asset.bytes.readUInt32LE(12));
 const mount={position:[.01,.02,-.03],rotation:[0,0,0,1]};
 const result=equipWeaponModel(body.doc,binary(body).length,{json:donor.doc,bin:binary(donor)},{...gun,mount},firearmEquipment);
 assert.equal(result.diagnostics.firearm,gun.id);
 assert.equal(result.diagnostics.socket,gun.socket);
 const follow=result.json.nodes[index].children.map(i=>result.json.nodes[i]).find(n=>n.extras?.forgeAttachmentRoot);
 assert.deepEqual(follow.translation,mount.position);assert.deepEqual(follow.rotation,mount.rotation);
 const add=result.json.meshes.filter(m=>m.extras?.forgeFirearm===gun.id);
 assert.equal(add.length,1);assert.equal(add[0].extras.forgeSlot,'FIREARM');
 assert.equal(result.meshRecords[0].forgeWeaponSourceMesh,0);
});
