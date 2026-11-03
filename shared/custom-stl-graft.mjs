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
function copyAsset(target,source,addView){
 const {json:doc,bin}=source;
 function remap(key,callback){
  const seen=new Map();return i=>{
   if(seen.has(i))return seen.get(i);
   const input=doc[key]?.[i];if(!input)fail('missing '+key+' entry '+i);
   const value=callback(structuredClone(input));
   const list=target[key]??=[],index=list.length;list.push(value);seen.set(i,index);return index;
  };
 }
 const viewMap=new Map();
 function view(i){
  if(viewMap.has(i))return viewMap.get(i);
  const v=doc.bufferViews?.[i],start=v?.byteOffset??0;
  if(!v||v.buffer!==0||v.extensions||start+v.byteLength>bin.length)fail('invalid or unsupported buffer view');
  const index=addView(bin.subarray(start,start+v.byteLength),v.target);
  if(v.byteStride!==undefined)target.bufferViews[index].byteStride=v.byteStride;
  viewMap.set(i,index);return index;
 }
 const accessor=remap('accessors',a=>{
  if(a.bufferView!==undefined)a.bufferView=view(a.bufferView);
  if(a.sparse){a.sparse.indices.bufferView=view(a.sparse.indices.bufferView);a.sparse.values.bufferView=view(a.sparse.values.bufferView)}
  return a;
 });
 const image=remap('images',im=>{if(im.uri||im.bufferView===undefined)fail('images must be embedded');im.bufferView=view(im.bufferView);return im});
 const sampler=remap('samplers',s=>s);
 const texture=remap('textures',t=>{
  if(t.source!==undefined)t.source=image(t.source);
  if(t.sampler!==undefined)t.sampler=sampler(t.sampler);
  for(const ext of Object.values(t.extensions||{}))if(ext.source!==undefined)ext.source=image(ext.source);
  return t;
 });
 function patchTextures(value){
  for(const [k,entry] of Object.entries(value)){
   if(!entry||typeof entry!=='object')continue;
   if(/Texture$/i.test(k)&&Number.isInteger(entry.index))entry.index=texture(entry.index);
   else patchTextures(entry);
  }
 }
 const material=remap('materials',m=>{
  patchTextures(m);m.extras={...m.extras,forgeCustomSTL:true,forgeCustomSTLArmour:m.name==='M_Custom_STL_Armour'};return m;
 });
 const mesh=remap('meshes',m=>{
  for(const p of m.primitives){
   if(p.extensions)fail('unsupported primitive extension');
   if(p.indices!==undefined)p.indices=accessor(p.indices);
   if(p.material!==undefined)p.material=material(p.material);
   p.attributes=Object.fromEntries(Object.entries(p.attributes).map(([k,v])=>[k,accessor(v)]));
   if(p.targets)p.targets=p.targets.map(t=>Object.fromEntries(Object.entries(t).map(([k,v])=>[k,accessor(v)])));
  }
  m.extras={...m.extras,forgeSlot:'HELMET',forgeCustomSTL:true};return m;
 });
 for(const key of ['extensionsUsed','extensionsRequired'])if(doc[key]?.length)target[key]=[...new Set([...(target[key]||[]),...doc[key]])];
 return {accessor,mesh};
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
  const {json:doc}=source, copier=copyAsset(target,source,addView), donorWorld=worldMatrices(doc);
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
