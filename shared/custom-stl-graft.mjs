import {copyAsset} from './glb-asset-copy.mjs';
import {Matrix4,Vector3,Quaternion} from '../app/web/vendor/three.module.js';

const fail=message=>{throw Error('Custom STL: '+message)};
const sameBind=(a,b)=>a.elements.every((v,i)=>Math.abs(v-b.elements[i])<1e-5);
function worldMatrices(doc){
 const parent=new Map(),cache=new Map();
 doc.nodes.forEach((node,i)=>(node.children||[]).forEach(c=>parent.set(c,i)));
 return function world(i){
  if(cache.has(i))return cache.get(i);
  const n=doc.nodes[i], local=n.matrix?new Matrix4().fromArray(n.matrix):new Matrix4().compose(new Vector3().fromArray(n.translation||[0,0,0]),new Quaternion().fromArray(n.rotation||[0,0,0,1]),new Vector3().fromArray(n.scale||[1,1,1]));
  if(parent.has(i))local.premultiply(world(parent.get(i)));
  cache.set(i,local);return local;
 };
}
export function nativeHelmetCollar(record,model){
 const terminator=model.frame==='AstartesTerminator';
 return record.objectId===(terminator?4049:4196)&&record.name===(terminator?'terminator_helmet_01':'soldier_helmet_01')&&record.material===(terminator?'default_ch_titus_undersuit_02':'default_ch_undersuit_v2');
}

/** Attach approved HEAD-local geometry and bind any flex joint to the exact native rig. */
export function graftCustomStlHelmet(target,model,headAsset,connector,addView){
 const targetWorld=worldMatrices(target);
 const named=new Map();
 for(const i of new Set(target.skins.flatMap(s=>[...s.joints,...(s.skeleton===undefined?[]:[s.skeleton])]))) {
  const name=target.nodes[i].name;
  if(!named.has(name))named.set(name,[]);
  named.get(name).push(i);
 }
 function joint(name,bind){
  const matches=(named.get(name)||[]).filter(i=>sameBind(targetWorld(i),bind));
  if(matches.length!==1)fail('cannot verify bind for '+name+' ('+model.id+')');
  return matches[0];
 }
 const head=joint('HEAD',new Matrix4().set(...model.headBindWorldGLTF.flat()));
 function append(source,neck){
  const {json:doc}=source, copier=copyAsset(target,source,addView,{materialExtras:m=>({forgeCustomSTL:true,forgeCustomSTLArmour:m.name==='M_Custom_STL_Armour'}),meshExtras:{forgeSlot:'HELMET',forgeCustomSTL:true}}), donorWorld=worldMatrices(doc);
  const roots=doc.scenes[doc.scene??0].nodes;
  const nodes=doc.nodes.flatMap((n,i)=>n.mesh===undefined?[]:[[i,n]]);
  if(!nodes.length)fail('empty mesh ('+model.id+')');
  for(const [i,node] of nodes){
   if((!neck&&!roots.includes(i))||node.children?.length||(node.skin!==undefined)!==neck)fail('unexpected asset hierarchy ('+model.id+')');
   const n=structuredClone(node);
   n.mesh=copier.mesh(n.mesh);
   n.extras={...n.extras,source_name:node.name,forgeSlot:'HELMET',forgeCustomSTL:model.id,...(neck?{forgeFlexibleNeck:true}:{forgeRigidHead:true})};
   if(neck){
    const skin=structuredClone(doc.skins[n.skin]);
    n.matrix=donorWorld(i).toArray();delete n.translation;delete n.rotation;delete n.scale;
    const remap=i=>joint(doc.nodes[i].name,donorWorld(i));
    skin.joints=skin.joints.map(remap);
    if(skin.skeleton!==undefined)skin.skeleton=remap(skin.skeleton);
    if(skin.inverseBindMatrices!==undefined)skin.inverseBindMatrices=copier.accessor(skin.inverseBindMatrices);
    n.skin=target.skins.length;target.skins.push(skin);
   }
   const index=target.nodes.length;target.nodes.push(n);
   if(neck)target.scenes[target.scene??0].nodes.push(index);
   else (target.nodes[head].children??=[]).push(index);
  }
  return nodes.length;
 }
 const headMeshes=append(headAsset,false),connectorMeshes=connector?append(connector,true):0;
 return {id:model.id,headJoint:'HEAD',headMeshes,connectorMeshes,sourceActorScale:model.sourceActorScale,...(model.motionLimitsYawDegrees?{motionLimitsYawDegrees:model.motionLimitsYawDegrees}:{})};
}

/** Keep the fitted part's assembled rest position, then follow its native joint. */
export function graftFittedStlPart(target,model,source,addView){
 const jointIds=[...new Set(target.skins.flatMap(s=>s.joints))].filter(i=>target.nodes[i].name===model.joint);
 if(jointIds.length!==1)fail('missing or ambiguous mount '+model.joint+' for '+model.id);
 const joint=jointIds[0],donorWorld=worldMatrices(source.json);
 // Fitting GLBs already include the actor scale. The builder applies it to the entire rig last.
 const invScale=1/model.sourceActorScale;
 const fromAssembly=worldMatrices(target)(joint).clone().invert().multiply(new Matrix4().makeScale(invScale,invScale,invScale));
 const copier=copyAsset(target,source,addView,{
  materialExtras:m=>({forgeCustomSTL:true,forgeCustomSTLArmour:/armour|armor/i.test(m.name||''),forgeSlot:model.slot}),
  meshExtras:{forgeSlot:model.slot,forgeCustomSTL:model.id},
 });
 let meshes=0;
 for(const [i,node] of source.json.nodes.entries()){
  if(node.mesh===undefined)continue;
  if(node.skin!==undefined)fail('expected a rigid fitted part: '+model.id);
  const index=target.nodes.length;
  const donor=donorWorld(i);
  target.nodes.push({name:node.name,mesh:copier.mesh(node.mesh),matrix:fromAssembly.clone().multiply(donor).toArray(),
   extras:{...node.extras,source_name:node.name,forgeSlot:model.slot,forgeCustomSTL:model.id,forgeRigidMount:model.joint}});
  (target.nodes[joint].children??=[]).push(index);
  meshes++;
 }
 if(!meshes)fail('empty fitted part: '+model.id);
 return {id:model.id,slot:model.slot,joint:model.joint,meshes,sourceActorScale:model.sourceActorScale};
}
