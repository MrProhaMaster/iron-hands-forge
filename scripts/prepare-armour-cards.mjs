/** Bake the complete catalogue from the same locally packaged library as the viewer.
 * node scripts/prepare-armour-cards.mjs DATA_ROOT OUTPUT_DIRECTORY
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {Matrix4,Vector3,Quaternion,Matrix3} from '../app/web/vendor/three.module.js';
import bionic from '../shared/left-bionic.cjs';
import iron from '../shared/iron-hands-library.cjs';
import retailUpdates from '../shared/sm2-update-library.cjs';
import astartes from '../shared/astartes-library.cjs';
import chaos from '../shared/chaos-library.cjs';
import stl from '../shared/custom-stl-library.cjs';
import {augmentCustomizationRegistry} from '../shared/customization-catalog.mjs';
import {hasPartGeometry} from '../shared/part-geometry.mjs';
import {createSourceGeometryClassifier} from '../shared/source-geometry.mjs';
import {cardMaterialRole,renderCard} from './card-raster.mjs';
import {cardJointTransforms,poseCardVertices} from './card-rest-pose.mjs';

const [dataRoot,out]=process.argv.slice(2);
if(!dataRoot||!out)throw Error('Specify offline data directory and card output directory.');
const read=rel=>JSON.parse(fs.readFileSync(path.join(dataRoot,rel),'utf8'));
const bionics=bionic.loadBionicLibrary(dataRoot), mod=astartes.loadAstartesLibrary(dataRoot);
const chaosLibrary=chaos.loadChaosLibrary(dataRoot);
const baseRegistry=chaos.withChaosFrames(read('production/roster/armor-options.json'),chaosLibrary);
const update=retailUpdates.loadUpdateLibrary(dataRoot);
const retailRegistry=retailUpdates.augmentUpdateRegistry(iron.augmentIronHandsRegistry(
 bionic.augmentBionicRegistry(baseRegistry,bionics),iron.loadIronHandsLibrary(dataRoot)),update);
const registry=stl.augmentCustomStlRegistry(augmentCustomizationRegistry(
 astartes.augmentAstartesRegistry(retailRegistry,mod)),stl.loadCustomStlLibrary(dataRoot));
const native=tpl=>path.relative(dataRoot,chaos.nativeSourcePath(dataRoot,tpl,chaosLibrary,'.glb')).split(path.sep).join('/');
const modFile=id=>astartes.resolveAstartesModel(mod,id).glb;
const tasks=new Map(), documents=new Map();
const identity=new Matrix4();
const trs=(pos,rot,scl)=>new Matrix4().compose(new Vector3(...(pos||[0,0,0])),new Quaternion(...(rot||[0,0,0,1])),new Vector3(...(scl||[1,1,1])));

// GLBs may be hundreds of MB. Read the JSON once, then only the accessor byte ranges needed for each part.
function source(file){
 if(documents.has(file))return documents.get(file);
 const fd=fs.openSync(path.join(dataRoot,file),'r');
 function bytes(start,count){const b=Buffer.allocUnsafe(count);if(fs.readSync(fd,b,0,count,start)!==count)throw Error('Truncated '+file);return b}
 const header=bytes(0,20),length=header.readUInt32LE(12),doc=JSON.parse(bytes(20,length));
 if(header.readUInt32LE()!==0x46546c67||header.readUInt32LE(4)!==2)throw Error('Invalid GLB '+file);
 const metaFile=file.replace(/\.glb$/,'.json'),meta=fs.existsSync(path.join(dataRoot,metaFile))?read(metaFile):null;
 const records=new Map(),parents=new Map(),worlds=new Map(),byName=new Map();
 const classify=meta?createSourceGeometryClassifier(meta):null;
 doc.nodes.forEach((node,i)=>{byName.set(node.name,i);for(const ch of node.children||[])parents.set(ch,i)});
 function world(i){
  if(worlds.has(i))return worlds.get(i);
  const n=doc.nodes[i],m=n.matrix?new Matrix4().fromArray(n.matrix):trs(n.translation,n.rotation,n.scale);
  if(parents.has(i))m.premultiply(world(parents.get(i)));
  worlds.set(i,m);return m;
 }
 doc.nodes.forEach((n,i)=>{
  if(n.mesh===undefined)return;
  const record=meta?.meshes[n.mesh];
  if(classify&&(!record||!classify(record).render))return;
  const id=record?.objectId||0;
  if(!records.has(id))records.set(id,[]);
  records.get(id).push(i);
 });
 function accessor(idx){
  const a=doc.accessors[idx],bv=doc.bufferViews[a.bufferView],Type=({5126:Float32Array,5125:Uint32Array,5123:Uint16Array,5121:Uint8Array})[a.componentType];
  const size=({VEC3:3,VEC4:4,SCALAR:1,MAT4:16})[a.type],unit=Type.BYTES_PER_ELEMENT;
  const stride=bv.byteStride||size*unit;
  const buffer=bytes(28+length+(bv.byteOffset||0)+(a.byteOffset||0),(a.count-1)*stride+size*unit);
  const packed=new Type(buffer.buffer,buffer.byteOffset,buffer.length/unit);
  if(stride===size*unit)return packed;
  const result=new Type(a.count*size);
  for(let i=0;i<a.count;i++)result.set(packed.subarray(i*stride/unit,i*stride/unit+size),i*size);
  return result;
 }
 const head=byName.get('HEAD');
 const height=head===undefined?null:new Vector3().setFromMatrixPosition(world(head));
 // Some mod constructors use Z-up. Convert each donor before combining its parts.
 const upright=height&&height.z>height.y*1.5?new Matrix4().makeRotationX(-Math.PI/2):identity;
 const jointsByName=new Map(),jointIds=new Set((doc.skins||[]).flatMap(skin=>skin.joints));
 for(const joint of jointIds)if(parents.has(joint))jointIds.add(parents.get(joint));
 for(const joint of jointIds){
  const name=doc.nodes[joint].name;
  if(name&&!jointsByName.has(name))jointsByName.set(name,joint);
 }
 const s={doc,world,byName,records,accessor,fd,upright,parents,jointsByName};documents.set(file,s);return s;
}
function component(file,ids,transform,poseRig){
 const db=source(file);
 const nodes=ids===null?[...db.records.values()].flat():[...new Set(ids)].flatMap(i=>db.records.get(i)||[]);
 const frame=transform||db.upright;
 return {file,nodes:[...new Set(nodes)].sort((a,b)=>a-b),...(poseRig&&poseRig!==file?{poseRig}:{}),...(!frame.equals(identity)?{matrix:frame.toArray()}:{} )};
}
const tactical=registry.classes.find(c=>c.id==='PVE_PVP_SOLDIER');
const previewRig=native(tactical.tpl);
const headOrnament=(slot,hint)=>slot==='MODDED_SLOT_1'&&/stud|laurel|skull_vanity|challenge|lens|optic/i.test(hint);
function modelChoices(c,option,showOnHelmet=false){
 if(option.forgeSm2Update){
  const model=update.byModel.get(option.forgeSm2Update.modelId);
  return [component(model.glb,option.resolvedObjectIds)];
 }
 if(option.forgeCustomSTL){
  const m=option.forgeCustomSTL;
  if(m.coordinateSpace==='frame-world')return [component(m.glb,null,identity)];
  return [component(m.glb,null,new Matrix4().set(...m.headBindWorldGLTF.flat()))];
 }
 if(option.forgeAstartes){
  const pieces=(option.components||[option]).filter(o=>o.resolvedObjectIds.length);
  const frameRig=c.forgeBodyFrame?modFile(c.forgeBodyFrame.sourceModel):native(c.tpl);
  const mixedDonors=new Set(pieces.map(o=>o.sourceAsset||option.forgeAstartes.modelId)).size>1;
  // Individually mounted donor parts must first share the same frame, including the ornament mannequin.
  const poseRig=showOnHelmet?previewRig:mixedDonors?frameRig:null;
  return pieces.map(o=>{
   let mount;
   if(o.attachment){
    const base=source(poseRig||frameRig),a=o.attachment;
    const bone=base.byName.get(a.followNodeName);
    if(bone===undefined)throw Error('Missing mount '+a.followNodeName);
    mount=base.upright.clone().multiply(base.world(bone)).multiply(trs(a.position,a.rotation));
   }
   return component(modFile(o.sourceAsset||option.forgeAstartes.modelId),o.resolvedObjectIds,mount,mount?null:poseRig);
  });
 }
 const tpl=option.forgeCrossClass?.asset||c.tpl;
 const base=c.forgeBodyFrame&&!option.forgeCrossClass?modFile(c.forgeBodyFrame.sourceModel):native(tpl);
 const items=[component(base,option.resolvedObjectIds)];
 if(option.forgeBionic){
  const arm=bionics.classes.find(row=>row.asset===tpl);
  items.push(component(arm.relativePath,null));
 }
 return items;
}
const incremental=process.argv.includes('--sm2-update-only');
const cards=incremental?JSON.parse(fs.readFileSync(path.join(out,'index.json'),'utf8')).cards:{};
for(const c of registry.classes.filter(c=>c.available)){
 const frame=cards[c.id]??={};
 for(const slot of c.slots){
  const bucket=frame[slot.id]??={};
  for(const o of slot.options){
   if(incremental&&!o.forgeSm2Update)continue;
   if(o.geometryAvailable===false||o.forgeUnavailable||!hasPartGeometry(o)||(o.equipmentActorMeshes?.length&&!o.meshes?.length))continue;
   if(o.meshes?.length&&!o.resolvedObjectIds?.length&&!o.forgeAstartes&&!o.forgeBionic&&!o.forgeCrossClass)continue;
   const casting=o.forgeCustomSTL?.coordinateSpace==='frame-world'&&slot.id.endsWith('PAULDRON');
   const hint=casting?(['ZP06','ZP07'].includes(o.forgeCustomSTL.id)?'gorgon-casting':'proha-casting'):(/shield|cape|cloak|backpack|powerplant|jetpack|studs?|laurels?|skull_vanity|accessory_challenge|lens|optic/i.exec([o.sourceOptionId||o.id,...(o.meshes||[])].join(' '))||[])[0]||'';
   const components=modelChoices(c,o,headOrnament(slot.id,hint)).filter(part=>part.nodes.length);
   if(!components.length)throw Error('No geometry for '+[c.id,slot.id,o.id].join('/'));
   const key=JSON.stringify([slot.id,hint,components]);
   if(!tasks.has(key))tasks.set(key,{components,slot:slot.id,hint,targets:[]});
   tasks.get(key).targets.push([bucket,o.id]);
  }
 }
}
console.log('Planned '+tasks.size+' source views for '+[...tasks.values()].reduce((s,t)=>s+t.targets.length,0)+' catalogue entries.');

function geometry({file,nodes,matrix,poseRig}){
 const s=source(file),result=[],palettes=new Map();
 for(const i of nodes){
  const node=s.doc.nodes[i],mesh=s.doc.meshes[node.mesh],model=s.world(i).clone();
  const retarget=poseRig&&node.skin!==undefined;
  if(retarget&&!palettes.has(node.skin))palettes.set(node.skin,cardJointTransforms(s,source(poseRig),s.doc.skins[node.skin]));
  if(matrix&&!retarget)model.premultiply(new Matrix4().fromArray(matrix));
  const normalMat=new Matrix3().getNormalMatrix(model),v=new Vector3();
  for(const p of mesh.primitives){
   if((p.mode??4)!==4||p.indices===undefined)throw Error('Unsupported primitive in '+file);
   const position=s.accessor(p.attributes.POSITION),normal=s.accessor(p.attributes.NORMAL),indices=s.accessor(p.indices);
   if(!model.equals(identity)){
    for(let k=0;k<position.length;k+=3){
     v.fromArray(position,k).applyMatrix4(model).toArray(position,k);
     v.fromArray(normal,k).applyNormalMatrix(normalMat).toArray(normal,k);
    }
   }
   if(retarget){
    const influences=[];
    for(const set of [0,1]){
     const joints=p.attributes['JOINTS_'+set],weights=p.attributes['WEIGHTS_'+set];
     if(joints!==undefined&&weights!==undefined)influences.push({joints:s.accessor(joints),weights:s.accessor(weights)});
    }
    poseCardVertices(position,normal,influences,palettes.get(node.skin));
   }
   const mat=s.doc.materials[p.material];
   result.push({position,normal,indices,material:mat?.name||'',name:mesh.name,
    role:mat?.extras?.forgeRole??mesh.extras?.forgeRole,opticalColor:mat?.extras?.forgeOpticalColor??mesh.extras?.forgeOpticalColor});
  }
 }
 return result;
}
let n=0;
const baseHelmet=tactical?.slots.find(s=>s.id==='HELMET')?.options.find(o=>o.id==='helmet_soldier_common_01');
function visibleSurfaces(parts){
 const hasLenses=parts.some(p=>cardMaterialRole(p)==='lenses');
 return parts.filter(p=>!/_decal$/i.test(p.name)&&!(hasLenses&&cardMaterialRole(p)==='glass'));
}
const mannequin=baseHelmet?visibleSurfaces(modelChoices(tactical,baseHelmet).flatMap(geometry)).map(p=>({...p,context:true})):[];
// Use a subdued retail helmet to show the location and scale of forehead ornaments.
// Test real indexed positions to exclude halo pieces, shoulder badges or actor-local geometry.
function fitsHelmet(parts){
 if(!mannequin.length)return false;
 let inHead=0,total=0;
 for(const {indices,position} of parts)for(let i=0;i<indices.length;i+=9){
  const k=indices[i]*3,x=position[k],y=position[k+1],z=position[k+2];
  total++;if(Math.abs(x)<.26&&y>2.23&&y<2.72&&Math.abs(z)<.29)inHead++;
 }
 return total&&inHead/total>.97;
}
fs.mkdirSync(out,{recursive:true});
for(const task of tasks.values()){
 const all=task.components.flatMap(geometry);
 // Unpainted decal carriers have zero opacity in Forge. Keep a component visible in a decal-only selection.
 const visible=visibleSurfaces(all);
 let subjects=visible.length?visible:all;
 if(headOrnament(task.slot,task.hint)&&fitsHelmet(subjects)){
  subjects=[...mannequin,...subjects.map(s=>({...s,ornament:true}))];
 }
 let png;
 try{png=renderCard(subjects,task.slot,task.hint)}catch(e){throw Error(task.slot+' / '+task.targets[0][1]+': '+e.message,{cause:e})}
 const name=crypto.createHash('sha256').update(png).digest('hex').slice(0,24)+'.png';
 if(!fs.existsSync(path.join(out,name)))fs.writeFileSync(path.join(out,name),png);
 for(const [bucket,id] of task.targets)bucket[id]=name;
 if((++n)%100===0)console.log(n+'/'+tasks.size);
}
for(const s of documents.values())fs.closeSync(s.fd);
const tmp=path.join(out,'index.json.tmp');
fs.writeFileSync(tmp,JSON.stringify({version:1,cards})+'\n');
fs.renameSync(tmp,path.join(out,'index.json'));
console.log('Complete.');
