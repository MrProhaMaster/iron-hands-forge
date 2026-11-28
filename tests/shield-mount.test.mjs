import assert from 'node:assert/strict';
import test from 'node:test';
import {fitEquippedShield,shieldAttachment} from '../shared/shield-mount.mjs';

function touchingPlates(socket, packDepth,firearmGrip=null) {
  const sourceModelId='astartes_combat_shield';
  const face = {attributes:{POSITION:0},indices:1};
  const doc = {
    nodes:[
      {name:socket,children:[1]},
      {children:[2],extras:{forgeAttachmentRoot:true,sourceModelId,followNodeName:socket}},
      {mesh:0,extras:{forgeActorAttachment:true,sourceModelId}},
      {mesh:1,translation:[0,0,packDepth]}
    ],
    meshes:[{name:'shield',primitives:[face]},{name:'support',primitives:[face]}],
    accessors:[
      {bufferView:0,count:3,type:'VEC3',componentType:5126},
      {bufferView:1,count:3,type:'SCALAR',componentType:5123}
    ],
    bufferViews:[{byteOffset:0,byteLength:36},{byteOffset:36,byteLength:6}]
  };
  const geometry=Buffer.alloc(42);
  [-.08,-.08,0, .08,-.08,0, 0,.08,0].forEach((v,i)=>geometry.writeFloatLE(v,4*i));
  [0,1,2].forEach((v,i)=>geometry.writeUInt16LE(v,36+2*i));
  const report=fitEquippedShield(doc,geometry,[2,3],firearmGrip);
  return {depth:doc.nodes[1].translation?.[2]??0,report};
}

test('stowed shield follows pack depth with a small positive clearance',()=>{
  for(const packDepth of [-.12,0,.05]){
    const {depth,report}=touchingPlates('shield_spine_pose',packDepth);
    const clearance=packDepth-depth;
    assert.equal(report.mode,'backpack');
    assert.ok(clearance>0 && clearance<.005);
    assert.ok(Math.abs(clearance-report.minimumClearance)<1e-6);
  }
});

test('held shield retains the active forearm socket and clears its surface',()=>{
  const {depth,report}=touchingPlates('shield_pos',0);
  assert.equal(report.mode,'arm');
  assert.ok(depth<0 && Math.abs(depth+report.minimumClearance)<1e-6);
});

test('native pistol-and-shield gait retains the animation-driven arm locator',()=>{
  const source={followNodeName:'shield_pos',position:[0,0,0],rotation:[0,0,0,1]};
  assert.equal(shieldAttachment({},'astartes_combat_shield',source,'arm','pistol'),source);
  const {depth,report}=touchingPlates('shield_pos',-.12,'pistol');
  assert.equal(depth,0);
  assert.deepEqual(report,{mode:'arm',nativeAnimatedSocket:true});
  assert.equal(touchingPlates('shield_spine_pose',-.12,'pistol').report.mode,'backpack');
  const support=shieldAttachment({},'astartes_combat_shield',source,'arm','two-handed');
  assert.equal(support.followNodeName,'ARM2L');
  assert.ok(Math.abs(Math.hypot(...support.rotation)-1)<.00001);
  assert.deepEqual(touchingPlates('ARM2L',-.12,'two-handed').report,{mode:'arm',supportForearm:true});
});
