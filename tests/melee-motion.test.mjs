import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {classHasPreviewMotion,motionPreviewChannels,resolveMotionBinding} from '../shared/motion-policy.mjs';

const config=JSON.parse(fs.readFileSync(new URL('../shared/motion-bindings.json',import.meta.url),'utf8'));
test('Chaos boots into a verified local native gait and cannot request the opposite faction',()=>{
 for(const [id,frame] of Object.entries(config.chaosClasses)){
  assert.ok(classHasPreviewMotion(config,id));
  for(const gait of ['walk','run']){
   const standard=resolveMotionBinding(config,frame.baseClassId,gait,'unarmed');
   const chaos=resolveMotionBinding(config,id,gait,'unarmed');
   assert.equal(chaos.output,standard.output);
   assert.equal(chaos.asset,frame.asset);
   for(const family of config.meleeCarry.families){
    const binding=resolveMotionBinding(config,id,gait,'melee','chaos-'+family);
    assert.equal(binding.meleeFamily,family);
    assert.equal(binding.output,config.meleeCarry.clips[gait].output);
    assert.throws(()=>resolveMotionBinding(config,id,gait,'melee','loyalist-'+family),/faction/);
    assert.throws(()=>resolveMotionBinding(config,frame.baseClassId,gait,'melee','chaos-'+family),/faction/);
   }
  }
 }
 assert.throws(()=>resolveMotionBinding(config,'CHAOS_PVE_PVP_TANK','walk','melee','chaos-__proto__'),/Unknown/);
});

test('binding the chosen hand and glove never edits the shared gait or another weapon',()=>{
 const key={name:'GUN_R',positionMode:'animated',rotationMode:'animated',positions:[[8,0,0],[9,0,0]],rotations:[[0,0,0,1],[0,0,0,1]]};
 const base={times:[0,1],channels:[key,{...key,name:'LEG1R'},{...key,name:'HANDR_glove'}],meleeGrips:{
  chainsword:{GUN_R:{position:[0,0,1],rotation:[0,1,0,0]}},
  power_fist:{HANDR_glove:{position:[1,0,0],rotations:[[0,0,0,1],[0,1,0,0]]}}
 }};
 const original=structuredClone(base);
 const [socket,leg]=motionPreviewChannels(base,{meleeFamily:'chainsword'});
 assert.deepEqual(socket.positions,[[0,0,1],[0,0,1]]);
 assert.deepEqual(socket.rotations,[[0,1,0,0],[0,1,0,0]]);
 assert.equal(leg,base.channels[1]);
 const [originalSocket,,glove]=motionPreviewChannels(base,{meleeFamily:'power_fist'});
 assert.equal(originalSocket,base.channels[0]);
 assert.equal(glove.rotationMode,'animated');
 assert.deepEqual(glove.rotations,base.meleeGrips.power_fist.HANDR_glove.rotations);
 assert.deepEqual(base,original);
 assert.throws(()=>motionPreviewChannels(base,{meleeFamily:'missing'}),/missing/);
});

test('the shoulder clearance correction is specific to the Chaos engineer and rejects stale motion files',()=>{
 const binding=resolveMotionBinding(config,'CHAOS_PVE_PVP_ENGINEER','walk','melee','chaos-power_halberd');
 const base={times:[0,1],channels:[{name:'ARM1R',positionMode:'fixed',rotationMode:'animated',positions:[[0,0,0],[0,0,0]],rotations:[[0,0,0,1],[0,0,0,1]]}],
  meleeGrips:{power_halberd:{}},meleeCarryFits:{[binding.meleeCarryFit]:{ARM1R:{position:[0,0,0],rotations:[[0,0,1,0],[0,1,0,0]]}}}};
 assert.throws(()=>motionPreviewChannels(base,binding),/fit is unavailable/);
 base.meleeCarryRevision=binding.meleeCarryRevision;
 assert.deepEqual(motionPreviewChannels(base,binding)[0].rotations,base.meleeCarryFits[binding.meleeCarryFit].ARM1R.rotations);
 const loyalist=resolveMotionBinding(config,'PVE_PVP_ENGINEER','walk','melee','loyalist-power_halberd');
 assert.equal(loyalist.meleeCarryFit,undefined);
 assert.equal(motionPreviewChannels(base,loyalist)[0],base.channels[0]);
});
