import test from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4} from '../app/web/vendor/three.module.js';
import {cardJointTransforms,poseCardVertices} from '../scripts/card-rest-pose.mjs';

function rig(height, upAxis=new Matrix4()) {
  const world=new Matrix4().makeTranslation(0,height,0);
  return {doc:{nodes:[{name:'HEAD'},{name:'eye_mount'}]}, parents:new Map([[1,0]]),
    jointsByName:new Map([['HEAD',0]]), world:()=>world, upright:upAxis};
}
function fit(source,target,y) {
  const palette=cardJointTransforms(source,target,{joints:[1,0]});
  const point=new Float32Array([.1,y,.15]), normal=new Float32Array([0,0,1]);
  poseCardVertices(point,normal,[{joints:[0,1,1,1], weights:[.25,.75,0,0]}],palette);
  return {point,normal};
}
test('grafted eye insert follows the target HEAD even when its own helper is absent',()=>{
  const {point,normal}=fit(rig(2.26045),rig(2.37134),2.33);
  assert.ok(Math.abs(point[1]-2.44089)<1e-6);
  assert.deepEqual(Array.from(normal),[0,0,1]);
});
test('native donor keeps its eye height and the card uses the target up axis once',()=>{
  const src=rig(2.37134), native=fit(src,src,2.44).point;
  assert.ok(Math.abs(native[1]-2.44)<1e-6);
  const {point,normal}=fit(src,rig(2.37134,new Matrix4().makeRotationX(-Math.PI/2)),2.44);
  assert.ok(Math.abs(point[2]+2.44)<1e-6);
  assert.ok(Math.abs(normal[1]-1)<1e-6);
});
