import {isShieldOption} from '../shared/shield-options.mjs';
import {resolveEquippedMotionData,resolveMotionBinding,motionPreviewChannels} from '../shared/motion-policy.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {normalizeRecipe,decodeRecipe} from '../shared/recipe-codec.mjs';
import chaosResources from '../shared/chaos-library.cjs';
import {validateFactionOutfit} from '../shared/faction-outfit.mjs';
import leftBionic from '../shared/left-bionic.cjs';
import {graftBionicModel} from '../shared/bionic-graft.mjs';
import {augmentCustomizationRegistry} from '../shared/customization-catalog.mjs';
import {clearRetiredGrooming,excludedPartSelection} from '../shared/part-exclusions.mjs';
import {graftCrossClassModel,readGraftAccessor} from '../shared/cross-class-graft.mjs';
import {equipmentForMotion,loadWeaponLibrary,resolveEquippedWeapon,meleeEquipment} from '../shared/weapon-library.mjs';
import {equipWeaponModel} from '../shared/weapon-graft.mjs';
import {createWeaponPrimitiveWriter} from '../shared/weapon-export.mjs';
import {shieldAttachment,fitEquippedShield} from '../shared/shield-mount.mjs';
import {restoreShieldSelection} from '../shared/shield-options.mjs';
import {graftAttachedModel} from '../shared/attachment-graft.mjs';
import {applyBodyFrameScale} from '../shared/body-frame-scale.mjs';
import {createSourceGeometryClassifier,classifySourceGeometry} from '../shared/source-geometry.mjs';
import {resolveAppearance,classifyMaterialRole} from '../shared/appearance.mjs';
import ironHands from '../shared/iron-hands-library.cjs';
import retailUpdates from '../shared/sm2-update-library.cjs';
import astartes from '../shared/astartes-library.cjs';
import customStl from '../shared/custom-stl-library.cjs';
import {graftCustomStlHelmet,graftFittedStlPart,nativeHelmetCollar} from '../shared/custom-stl-graft.mjs';
import {renderDecalTexture,renderSourceDecalTexture,NATIVE_DECAL_SAMPLER} from '../shared/iron-hands-appearance.mjs';
import {sourceDecalCarriers} from '../shared/source-decal-carriers.mjs';
import {loadServoPose,applyServoPose} from '../shared/servo-arm.mjs';
import {filterServoMotionChannels} from '../shared/servo-motion-policy.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const VERSION=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json'),'utf8')).version;
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const sourceRender=record=>classifySourceGeometry(record).render;
function readMetadata(file){const meta=read(file),classify=createSourceGeometryClassifier(meta);meta.meshes=meta.meshes.map(record=>({...record,forgeSourceGeometry:classify(record)}));return meta;}
const linear=h=>[1,3,5].map(i=>{const v=parseInt(h.slice(i,i+2),16)/255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)});
function prototypeMaterial(original,name,soldier,slot){
 const role=classifyMaterialRole(original?.name||'',name),value=resolveAppearance(soldier,slot,role);
 const color=value.color,metallic=value.metallic,rough=value.roughness,emissive=value.emissive?linear(value.emissive):undefined;
 let alpha=value.opacity;
 if(/_decal$/.test(name))alpha=0;
 return{name:'Forge preview / '+(original?.name||name),pbrMetallicRoughness:{baseColorFactor:[...linear(color),alpha],metallicFactor:metallic,roughnessFactor:rough},...(alpha<1?{alphaMode:'BLEND',doubleSided:true}:{}),...(emissive?{emissiveFactor:emissive}:{}),extras:{sourceMaterial:original?.name,previewMaterial:true,...(/_decal$/.test(name)?{forgeInvisibleDecal:true}:{})}};
}
function loadGLB(file){const b=fs.readFileSync(file);if(b.length<28||b.readUInt32LE(0)!==0x46546c67||b.readUInt32LE(4)!==2||b.readUInt32LE(8)!==b.length)throw Error('Invalid GLB: '+file);const len=b.readUInt32LE(12);if(28+len>b.length||b.readUInt32LE(16)!==0x4e4f534a||b.readUInt32LE(24+len)!==0x004e4942||b.readUInt32LE(20+len)!==b.length-28-len)throw Error('Invalid GLB chunks: '+file);const json=JSON.parse(b.subarray(20,20+len)),bin=b.subarray(28+len);return{bytes:b,json,bin}}
export async function buildRecipe(input,{dataRoot,out,onlySlots,omitAnimation=false,includeAssemblyGauntlet=false}={}){
 if(onlySlots!==undefined&&(!Array.isArray(onlySlots)||onlySlots.some(x=>typeof x!=='string')))throw Error('onlySlots must be slot IDs');
 const recipe=normalizeRecipe(input),motionConfig=read(path.join(ROOT,'shared/motion-bindings.json'));dataRoot=path.resolve(dataRoot);out=path.resolve(out);fs.mkdirSync(out,{recursive:true});
 const chaosLibrary=chaosResources.loadChaosLibrary(dataRoot),rawRegistry=chaosResources.withChaosFrames(read(path.join(dataRoot,'production/roster/armor-options.json')),chaosLibrary);
 const sourceFile=(tpl,ext)=>chaosResources.nativeSourcePath(dataRoot,tpl,chaosLibrary,ext);
 const servoLibrary=loadServoPose(dataRoot),library=leftBionic.loadBionicLibrary(dataRoot),ironHandsLibrary=ironHands.loadIronHandsLibrary(dataRoot),astartesLibrary=astartes.loadAstartesLibrary(dataRoot),customStlLibrary=customStl.loadCustomStlLibrary(dataRoot),updateLibrary=retailUpdates.loadUpdateLibrary(dataRoot);
 const retailRegistry=retailUpdates.augmentUpdateRegistry(ironHands.augmentIronHandsRegistry(leftBionic.augmentBionicRegistry(rawRegistry,library),ironHandsLibrary),updateLibrary);
 const nativeRegistry=astartes.augmentAstartesRegistry(retailRegistry,astartesLibrary),registry=customStl.augmentCustomStlRegistry(augmentCustomizationRegistry(nativeRegistry),customStlLibrary),sourceRoot=path.join(dataRoot,'assets/characters/SM2-retail-constructors/source-v5'),sourceManifest=read(path.join(sourceRoot,'manifest.json'));
 const verifiedAssets=[...sourceManifest.assets,...chaosLibrary.assets];
 const {Matrix4,Vector3,Quaternion}=await import(pathToFileURL(path.join(ROOT,'app/web/vendor/three.module.js')).href);
 const plans=recipe.soldiers.map(s=>{const c=registry.classes.find(c=>c.id===s.classId&&c.available);if(!c)throw Error('Unsupported class: '+s.classId);clearRetiredGrooming(s.selection,c);restoreShieldSelection(s,c);if(!/^[A-Za-z0-9_]+$/.test(c.tpl))throw Error('Unsafe template name');const record=verifiedAssets.find(a=>a.asset===c.tpl&&a.transformValidation==='passed'&&a.restSkinValidation==='passed'&&a.weightPackingValidation==='passed'&&a.skinProfileWeldValidation==='passed');if(!record)throw Error('No verified V5 model: '+s.classId);const parts=[];for(const [slotId,optionId]of Object.entries(s.selection)){const customRestricted=customStl.restrictedCustomStlSelection(customStlLibrary,s.classId,slotId,optionId),restricted=customRestricted||astartes.restrictedPartSelection(astartesLibrary,s.classId,slotId,optionId);if(restricted){const error=Error((customRestricted?'This Custom STL part requires a different body frame: ':'This armour part is only available for the Terminator body frame: ')+restricted.name+' ('+optionId+')');error.code='incompatible_body_frame';error.optionId=restricted.id;error.allowedClassIds=restricted.allowedClassIds;throw error}}for(const slot of c.slots){const id=s.selection[slot.id];if(!id){if(slot.forgeAddedSlot)continue;if(slot.options.every(o=>o.equipmentActorMeshes?.length&&!o.meshes?.length))continue;throw Error('Missing armour selection '+slot.id)}const option=slot.options.find(o=>o.id===id);if(!option){const excluded=excludedPartSelection(nativeRegistry,s.classId,slot.id,id);if(excluded)throw Error('This armour part was removed from the Forge registry: '+excluded.name+' ('+id+')');throw Error('Unknown armour option '+slot.id+': '+id)}if(option.forgeUnavailable)throw Error('Astartes source geometry is unavailable: '+id);if(option.equipmentActorMeshes?.length&&!option.meshes?.length)throw Error('External equipment is not connected: '+id);if(!Array.isArray(option.resolvedObjectIds))throw Error('Unresolved local catalogue: '+id);if(option.meshes?.length&&!option.resolvedObjectIds.length)throw Error('Geometry unavailable: '+id);if(!onlySlots||onlySlots.includes(slot.id))parts.push({slot:slot.id,option})}for(const key of Object.keys(s.selection))if(!c.slots.some(x=>x.id===key))throw Error('Unknown armour slot: '+key);validateFactionOutfit(s,c);return{s,c,parts}});
 const files=[],astartesDonors=new Map(),equipment=new Map();
 for(let index=0;index<plans.length;index++){
  const {s,c,parts:sourceParts}=plans[index],motion=s.motion||null;
  const kind=equipmentForMotion(motion);
  const shieldOnArm=kind?.field==='firearm'&&s.shieldMount==='arm'&&sourceParts.some(p=>isShieldOption(p.option));
  const binding=motion?resolveMotionBinding(motionConfig,s.classId,motion.gait,motion.stance,kind?motion[kind.field]:undefined,{shieldOnArm}):null;
  if(binding&&binding.asset!==c.tpl)throw Error('Motion and body template do not match');
  if(kind&&!equipment.has(kind))equipment.set(kind,loadWeaponLibrary(dataRoot,motionConfig,kind));
  const weapon=resolveEquippedWeapon(equipment.get(kind)?.weapons||[],c,motion);
  const shieldGrip=shieldOnArm?(weapon.native?.category==='one handed gun'?'pistol':'two-handed'):null;
  const hasPowerFist=kind===meleeEquipment&&weapon?.family==='power_fist';
  let equippedParts=sourceParts;
  if(hasPowerFist){
   equippedParts=sourceParts.filter(part=>part.slot!=='RIGHT_GAUNTLET');
   // In the studio the glove is displayed beside the marine until motion starts.
   // Append its replacement armour last so shared donor meshes stay with the outfit.
   if(includeAssemblyGauntlet)equippedParts.push(...sourceParts.filter(part=>part.slot==='RIGHT_GAUNTLET'));
  }
  const parts=equippedParts.flatMap(p=>p.option.forgeAstartes&&p.option.components?p.option.components.map((component,componentIndex)=>({slot:p.slot,option:{...p.option,...component,attachment:component.attachment,components:undefined,forgeAstartes:{...p.option.forgeAstartes,modelId:component.sourceAsset,componentIndex}}})):[p]),frameModel=c.forgeBodyFrame?astartes.resolveAstartesModel(astartesLibrary,c):null,file=frameModel?astartes.resourcePath(dataRoot,frameModel.glb):sourceFile(c.tpl,'.glb'),source=loadGLB(file),bytes=source.bytes,meta=readMetadata(frameModel?astartes.resourcePath(dataRoot,frameModel.metadata):sourceFile(c.tpl,'.json'));
  let old=source.json,bin=source.bin;
  if(old.meshes.length!==meta.meshes.length||old.meshes.some((m,i)=>m.name!==meta.meshes[i].name))throw Error('Source mesh identity check failed');
  const directAstartes=p=>!p.option.attachment&&p.option.forgeAstartes?.modelId===frameModel?.id&&!!frameModel;
  const nativeParts=parts.filter(p=>directAstartes(p)||!p.option.forgeCrossClass&&!p.option.forgeAstartes&&!p.option.forgeSm2Update),foreignParts=parts.filter(p=>p.option.forgeCrossClass&&!p.option.forgeAstartes&&!p.option.forgeSm2Update&&p.option.meshes.length),preparedParts=parts.filter(p=>(p.option.forgeSm2Update||p.option.forgeAstartes&&!directAstartes(p))&&p.option.meshes.length);
  const addon=nativeParts.some(p=>p.option.forgeBionic)?leftBionic.loadBionicClass({dataRoot,classId:s.classId,asset:c.tpl}):null;
  if(addon){const graft=graftBionicModel(old,bin.length,addon.addonDoc,addon.addonBin,addon.optionRecord);old=graft.json;bin=Buffer.concat([bin,graft.appendBinary]);meta.meshes.push(...graft.meshRecords);meta.objectMetadata??=[];meta.objectMetadata.push(graft.objectRecord)}
  let objectIds=new Set(nativeParts.flatMap(p=>p.option.resolvedObjectIds));
  if(typeof leftBionic.filterBionicObjectIds==='function')objectIds=new Set(leftBionic.filterBionicObjectIds(nativeParts,objectIds));
  else if(addon&&objectIds.has(addon.optionRecord.objectId))for(const id of addon.optionRecord.excludeObjectIds??[])objectIds.delete(id);
  const importedSourceObjects=new Set(),graftDiagnostics=[],slotByObjectId=new Map(nativeParts.flatMap(p=>p.option.resolvedObjectIds.map(id=>[id,p.slot])));
  // Tactical supplies the skinned mounting cup in the pauldron slot itself.
  // Its print replaces only the outer plate; Terminator has its cup in the gauntlet.
  if(nativeParts.some(p=>p.slot==='LEFT_PAULDRON' && p.option.forgeCustomSTL?.frame==='Tactical')){
   const mount=meta.meshes.filter(m=>m.name==='torso_l_pauldron' && sourceRender(m));
   if(!mount.length)throw Error('Missing native Tactical shoulder mount');
   for(const mesh of mount){
    objectIds.add(mesh.objectId);
    slotByObjectId.set(mesh.objectId,'LEFT_PAULDRON');
   }
  }
  for(let donorIndex=0;donorIndex<foreignParts.length;donorIndex++){
   const part=foreignParts[donorIndex],ref=part.option.forgeCrossClass,donorClass=nativeRegistry.classes.find(x=>x.available&&x.id===ref.classId&&x.tpl===ref.asset);
   if(!donorClass)throw Error('Foreign armour source is not in the packaged catalogue: '+ref.classId);
   const donorSlot=donorClass.slots.find(x=>x.id===ref.slotId);
   const donorOption=(part.option.forgeLegacyAlias && donorSlot?.forgePriorDonors?.[ref.optionId])||donorSlot?.options.find(x=>x.id===ref.optionId);
   if(!donorOption||JSON.stringify(donorOption.resolvedObjectIds)!==JSON.stringify(part.option.resolvedObjectIds))throw Error('Foreign armour catalogue identity mismatch');
   const verified=verifiedAssets.find(a=>a.asset===ref.asset&&a.transformValidation==='passed'&&a.restSkinValidation==='passed'&&a.weightPackingValidation==='passed'&&a.skinProfileWeldValidation==='passed');
   if(!verified)throw Error('Foreign armour source has not passed source validation');
   const donor=loadGLB(sourceFile(ref.asset,'.glb')),donorMeta=readMetadata(sourceFile(ref.asset,'.json')),ids=new Set(donorOption.resolvedObjectIds);
   if(donorOption.forgeBionic){const bionic=leftBionic.loadBionicClass({dataRoot,classId:ref.classId,asset:ref.asset}),prepared=graftBionicModel(donor.json,donor.bin.length,bionic.addonDoc,bionic.addonBin,bionic.optionRecord);donor.json=prepared.json;donor.bin=Buffer.concat([donor.bin,prepared.appendBinary]);donorMeta.meshes.push(...prepared.meshRecords);donorMeta.objectMetadata??=[];donorMeta.objectMetadata.push(prepared.objectRecord)}
   const selected=donor.json.nodes.flatMap((n,i)=>n.mesh!==undefined&&ids.has(donorMeta.meshes[n.mesh].objectId)&&!importedSourceObjects.has('native:'+ref.asset+':'+donorMeta.meshes[n.mesh].objectId)&&sourceRender(donorMeta.meshes[n.mesh])?[i]:[]);
   if(!selected.length){if(donor.json.nodes.some(n=>n.mesh!==undefined&&ids.has(donorMeta.meshes[n.mesh].objectId)&&sourceRender(donorMeta.meshes[n.mesh])))continue;throw Error('Selected foreign armour has no render geometry')}
   for(const node of selected)importedSourceObjects.add('native:'+ref.asset+':'+donorMeta.meshes[donor.json.nodes[node].mesh].objectId);
   const graft=graftCrossClassModel(old,bin.length,donor.json,donor.bin,{selectedNodes:selected,meshRecords:donorMeta.meshes,slotId:part.slot,sourceClassId:ref.classId,objectIdBase:1000000000+donorIndex*100000});
   old=graft.json;bin=Buffer.concat([bin,graft.appendBinary]);meta.meshes.push(...graft.meshRecords);meta.objectMetadata??=[];meta.objectMetadata.push(...graft.objectRecords);
   for(const id of graft.objectIds){objectIds.add(id);slotByObjectId.set(id,part.slot)}
   graftDiagnostics.push(graft.diagnostics);
  }
  for(let donorIndex=0;donorIndex<preparedParts.length;donorIndex++){
   const part=preparedParts[donorIndex],update=part.option.forgeSm2Update,ref=update||part.option.forgeAstartes;
   const model=update?updateLibrary.byModel.get(ref.modelId):astartes.resolveAstartesModel(astartesLibrary,ref.modelId);
   const donorKey=update?'retail-16:'+model.id:model.id, locate=update?retailUpdates.resourcePath:astartes.resourcePath;
   const sourceOption=update?updateLibrary.byOption.get([ref.classId,ref.slotId,ref.optionId].join('|')):astartesLibrary.options.find(o=>o.id===ref.optionId&&o.slotId===ref.slotId)||astartesLibrary.nativeShieldActors?.find(o=>o.id===ref.optionId&&o.slotId===ref.slotId),record=ref.componentIndex===undefined?sourceOption:sourceOption?.components?.[ref.componentIndex];
   if(!record||record.sourceAsset!==ref.modelId||JSON.stringify(record.resolvedObjectIds)!==JSON.stringify(part.option.resolvedObjectIds))throw Error('Prepared armour option catalogue identity mismatch: '+ref.optionId);
   let cached=astartesDonors.get(donorKey);if(!cached){cached={donor:loadGLB(locate(dataRoot,model.glb)),donorMeta:readMetadata(locate(dataRoot,model.metadata))};astartesDonors.set(donorKey,cached)}
   const {donor,donorMeta}=cached,ids=new Set(record.resolvedObjectIds);
   if(donor.json.meshes.length!==donorMeta.meshes.length||donor.json.meshes.some((m,i)=>m.name!==donorMeta.meshes[i].name))throw Error('Astartes source mesh identity check failed');
   const selected=donor.json.nodes.flatMap((n,i)=>n.mesh!==undefined&&ids.has(donorMeta.meshes[n.mesh].objectId)&&!importedSourceObjects.has('prepared:'+donorKey+':'+donorMeta.meshes[n.mesh].objectId)&&sourceRender(donorMeta.meshes[n.mesh])?[i]:[]);
   if(!selected.length){if(donor.json.nodes.some(n=>n.mesh!==undefined&&ids.has(donorMeta.meshes[n.mesh].objectId)&&sourceRender(donorMeta.meshes[n.mesh])))continue;throw Error('Selected Astartes armour has no render geometry')}
   for(const node of selected)importedSourceObjects.add('prepared:'+donorKey+':'+donorMeta.meshes[donor.json.nodes[node].mesh].objectId);
   const graft=record.attachment?graftAttachedModel(old,bin.length,donor.json,donor.bin,{selectedNodes:selected,meshRecords:donorMeta.meshes,slotId:part.slot,sourceModelId:model.id,...shieldAttachment(old,model.id,record.attachment,s.shieldMount,shieldGrip),objectIdBase:1200000000+donorIndex*100000}):graftCrossClassModel(old,bin.length,donor.json,donor.bin,{selectedNodes:selected,meshRecords:donorMeta.meshes,slotId:part.slot,sourceClassId:model.sourceClassId,objectIdBase:1200000000+donorIndex*100000});
   old=graft.json;bin=Buffer.concat([bin,graft.appendBinary]);meta.meshes.push(...graft.meshRecords.map((record,i)=>({...record,forgePreparedDonor:donorKey,forgePreparedMesh:donor.json.nodes[selected[i]].mesh})));meta.objectMetadata??=[];meta.objectMetadata.push(...graft.objectRecords);
   for(const id of graft.objectIds){objectIds.add(id);slotByObjectId.set(id,part.slot)}
   graftDiagnostics.push({...graft.diagnostics,...(update?{sm2UpdateModel:model.id,sm2UpdateOption:sourceOption.sourceOptionId}:{astartesModel:model.id,astartesOption:sourceOption.sourceOptionId}),...(ref.componentIndex!==undefined?{componentIndex:ref.componentIndex}:{})});
  }
  const weaponSource=weapon?loadGLB(weapon.modelPath):null;
  if(weapon){
   const graft=equipWeaponModel(old,bin.length,weaponSource,weapon,kind);
   old=graft.json;bin=Buffer.concat([bin,graft.appendBinary]);meta.meshes.push(...graft.meshRecords);
   meta.objectMetadata??=[];meta.objectMetadata.push(...graft.objectRecords);
   for(const id of graft.objectIds){objectIds.add(id);slotByObjectId.set(id,kind.slot)}
   graftDiagnostics.push(graft.diagnostics);
  }
  const decalByObjectId=new Map();
  for(const [decalSlot,appearance]of Object.entries(s.appearance?.decals||{})){
   if(onlySlots&&!onlySlots.includes(decalSlot))continue;
   const part=parts.find(p=>p.slot===decalSlot);if(!part)throw Error('Decal has no selected armour slot: '+decalSlot);
   if(part.option.forgeAstartes||part.option.forgeSm2Update){
    const sourceCarrierIds=[],targetCarrierIds=[];
    for(const component of parts.filter(p=>p.slot===decalSlot&&(p.option.forgeAstartes||p.option.forgeSm2Update))){
     const update=component.option.forgeSm2Update,ref=update||component.option.forgeAstartes,model=update?updateLibrary.byModel.get(ref.modelId):astartes.resolveAstartesModel(astartesLibrary,ref.modelId);
     const key=update?'retail-16:'+model.id:model.id,locate=update?retailUpdates.resourcePath:astartes.resourcePath;
     let cached=astartesDonors.get(key);if(!cached){cached={donor:loadGLB(locate(dataRoot,model.glb)),donorMeta:readMetadata(locate(dataRoot,model.metadata))};astartesDonors.set(key,cached)}
     const carriers=sourceDecalCarriers({slot:decalSlot,option:component.option,metadata:cached.donorMeta,document:cached.donor.json});
     if(!carriers.supported)continue;
     const indices=new Set(carriers.meshIndices);
     const targets=meta.meshes.filter((record,i)=>objectIds.has(record.objectId)&&slotByObjectId.get(record.objectId)===decalSlot&&((frameModel?.id===key&&!record.forgePreparedDonor&&indices.has(i))||(record.forgePreparedDonor===key&&indices.has(record.forgePreparedMesh))));
     if(!targets.length)throw Error('Selected source decal surface was not included in the assembled pauldron');
     sourceCarrierIds.push(...carriers.objectIds);targetCarrierIds.push(...targets.map(record=>record.objectId));
    }
    if(!targetCarrierIds.length)throw Error('This pauldron has no emblem area. Choose a blank pauldron to apply this emblem.');
    const request={slot:decalSlot,decalId:appearance.id,color:appearance.color,secondaryColor:appearance.secondaryColor,tertiaryColor:appearance.tertiaryColor};
    const rendered=renderSourceDecalTexture(dataRoot,ironHandsLibrary,request,{carrierObjectIds:[...new Set(sourceCarrierIds)]});
    for(const id of new Set(targetCarrierIds))decalByObjectId.set(id,{...rendered,decalId:appearance.id,slot:decalSlot});
    graftDiagnostics.push({astartesDecal:appearance.id,slotId:decalSlot,sourceCarrierReused:true,sourceCarrierObjectIds:[...new Set(sourceCarrierIds)],targetCarrierObjectIds:[...new Set(targetCarrierIds)],nativeUV0:true});
    continue;
   }
   const ref=part.option.forgeCrossClass;
   const request={classId:ref?.classId||s.classId,slot:decalSlot,armorOptionId:ref?.optionId||part.option.id,decalId:appearance.id,color:appearance.color,secondaryColor:appearance.secondaryColor,tertiaryColor:appearance.tertiaryColor};
   const plan=ironHands.resolveIronHandsDecal(ironHandsLibrary,request);if(plan.clear)continue;
   const rendered=renderDecalTexture(dataRoot,ironHandsLibrary,request),donor=loadGLB(ironHands.resourcePath(dataRoot,plan.carrierGLB));
   const selected=[...new Set(plan.carriers.flatMap(x=>x.glbNodeIndices))];
   const carrierMeta=donor.json.meshes.map((mesh,mi)=>({name:mesh.name,objectId:plan.carriers.find(x=>x.glbMeshIndices.includes(mi))?.nativeObjectId}));
   const graft=graftCrossClassModel(old,bin.length,donor.json,donor.bin,{selectedNodes:selected,meshRecords:carrierMeta,slotId:decalSlot,sourceClassId:request.classId,objectIdBase:1500000000+decalByObjectId.size*10000,forceVisible:true});
   old=graft.json;bin=Buffer.concat([bin,graft.appendBinary]);meta.meshes.push(...graft.meshRecords);meta.objectMetadata??=[];meta.objectMetadata.push(...graft.objectRecords);
   for(const id of graft.objectIds){objectIds.add(id);slotByObjectId.set(id,decalSlot);decalByObjectId.set(id,{...rendered,decalId:appearance.id,slot:decalSlot})}
   graftDiagnostics.push({...graft.diagnostics,nativeDecal:appearance.id});
  }
  const servoPose=applyServoPose(old,servoLibrary,{parts,targetClassId:s.classId});old=servoPose.json;
  const servoSummary={applied:servoPose.applied,reason:servoPose.reason,policy:servoPose.policy,revision:servoPose.revision,bones:servoPose.bones,originalInverseBindMatrices:servoPose.originalInverseBindMatrices,tubeBindPreserved:servoPose.tubeBindPreserved,source:servoPose.source};
  const customHelmet=parts.find(p=>p.slot==='HELMET')?.option.forgeCustomSTL;
  const fittedParts=parts.map(p=>p.option.forgeCustomSTL).filter(m=>m?.coordinateSpace==='frame-world');
  const fittedModels=new Map(fittedParts.map(part=>[part.id,loadGLB(path.join(dataRoot,part.glb))]));
  // A portable pauldron includes its reference shell for standalone GLB viewers.
  // In the constructor, use the painted and skinned stock shell from this actor.
  for(const part of fittedParts){
   if(part.frame !== 'Tactical' || part.slot !== 'LEFT_PAULDRON')continue;
   const file=fittedModels.get(part.id);
   const bases=file.json.nodes.filter(n=>n.mesh!==undefined && n.extras?.forgeNativePauldronBase==='soldier_shoulder_L_01');
   if(!bases.length)continue;
   const native=meta.meshes.filter(m=>m.name==='soldier_shoulder_L_01' && sourceRender(m));
   if(bases.length!==1 || native.length!==1)throw Error('Ambiguous or missing stock Tactical pauldron: '+part.id);
   objectIds.add(native[0].objectId);
   slotByObjectId.set(native[0].objectId,part.slot);
   const anchor={...bases[0]};
   delete anchor.mesh;
   const nodes=file.json.nodes.map(n=>n===bases[0]?anchor:n);
   fittedModels.set(part.id,{...file,json:{...file.json,nodes}});
  }
  const shoulderSocketFits=new Map();
  for(const part of fittedParts){
    const fit=fittedModels.get(part.id).json.asset.extras?.forgeShoulderCup;
    if(!fit)continue;
    if(part.frame==='Tactical' && part.slot==='LEFT_PAULDRON'){
      shoulderSocketFits.set('LEFT_PAULDRON/torso_l_pauldron',fit);
    }else if(part.frame==='AstartesTerminator'){
      if(part.slot==='LEFT_PAULDRON')shoulderSocketFits.set('LEFT_GAUNTLET/terminator_L_pauldrons_01',fit);
      if(part.slot==='RIGHT_PAULDRON')shoulderSocketFits.set('RIGHT_GAUNTLET/terminator_R_pauldrons_01',fit);
    }
  }
  const collarNodes=new Set(customHelmet?old.nodes.flatMap((n,i)=>n.mesh!==undefined&&nativeHelmetCollar(meta.meshes[n.mesh],customHelmet)?[i]:[]):[]);
  if(customHelmet&&collarNodes.size!==1)throw Error('Custom STL native neck seal could not be verified: '+customHelmet.id);
  const selectedNodes=new Set(old.nodes.flatMap((n,i)=>n.mesh!==undefined&&(collarNodes.has(i)||objectIds.has(meta.meshes[n.mesh].objectId)&&sourceRender(meta.meshes[n.mesh]))?[i]:[]));
  const shieldFit=fitEquippedShield(old,bin,selectedNodes,shieldGrip);
  if(shieldFit)graftDiagnostics.push({shieldMount:shieldFit});
  const collarMeshes=new Set([...collarNodes].map(i=>old.nodes[i].mesh));
  if(!selectedNodes.size&&!fittedParts.length){const error=Error('Recipe contains no geometry');error.code='no_geometry';throw error}
  const sourceOwners=new Set([...selectedNodes].map(i=>meta.meshes[old.nodes[i].mesh].objectId));
  for(const id of objectIds)if(!sourceOwners.has(id)&&meta.meshes.some(m=>m.objectId===id&&sourceRender(m)))throw Error('Missing requested source object '+id);
  const clipPath=binding&&!omitAnimation?path.join(dataRoot,'assets/animations',binding.output):null;
  if(clipPath&&!fs.existsSync(clipPath))throw Error('The selected motion clip is not prepared locally');
  const sourceClip=clipPath?read(clipPath):null;
  const clip=sourceClip&&kind?.field==='firearm'?resolveEquippedMotionData(sourceClip,binding):sourceClip;
  const previewChannels=clip?filterServoMotionChannels(motionPreviewChannels(clip,binding),servoPose.applied,!!binding.firearm):[];
  const byName=new Map(old.nodes.map((n,i)=>[n.name,i])),parent=new Map();old.nodes.forEach((n,i)=>(n.children||[]).forEach(ch=>parent.set(ch,i)));
  const matched=clip?previewChannels.filter(ch=>byName.has(ch.name)):[],missing=clip?previewChannels.filter(ch=>!byName.has(ch.name)).map(c=>c.name):[];
  const helpers=old.nodes.flatMap((n,i)=>n.extras?.forgeBionicHelper||n.extras?.forgeLeftBionicHelper||n.extras?.forgeCrossClassHelper?[i]:[]);
  const keep=new Set([...selectedNodes,...old.skins.flatMap(s=>s.joints),...helpers,...matched.map(ch=>byName.get(ch.name))]);for(const id of [...keep])for(let p=parent.get(id);p!==undefined;p=parent.get(p))keep.add(p);
  const nodeIds=[...keep].sort((a,b)=>a-b),nodeMap=new Map(nodeIds.map((id,i)=>[id,i])),meshIds=[...new Set([...selectedNodes].map(i=>old.nodes[i].mesh))].sort((a,b)=>a-b),meshMap=new Map(meshIds.map((id,i)=>[id,i]));
  const g={asset:{version:'2.0',generator:'Iron Hands Forge '+VERSION,extras:{recipe:s,catalog:recipe.catalog,sourceVersion:5,sourceAsset:c.tpl,sourceSHA256:hash(bytes),...(c.forgeBodyFrame?{forgeBodyFrame:c.forgeBodyFrame}:{}),prototypeMaterials:true,servoStartupPose:servoSummary,forgeServoPose:servoSummary}},scene:0,scenes:[{name:s.role,nodes:old.scenes[old.scene||0].nodes.filter(n=>nodeMap.has(n)).map(n=>nodeMap.get(n))}],nodes:nodeIds.map(id=>{const n=structuredClone(old.nodes[id]);if(n.mesh!==undefined){if(selectedNodes.has(id)){const mi=n.mesh;n.mesh=meshMap.get(mi);n.extras={...n.extras,source_name:old.meshes[mi].name,sourceObjectId:meta.meshes[mi].objectId,forgeSlot:collarNodes.has(id)?'HELMET':slotByObjectId.get(meta.meshes[mi].objectId)||n.extras?.forgeSlot,...(collarNodes.has(id)?{forgeNativeNeckSeal:true}:{})}}else{delete n.mesh;delete n.skin}}if(n.children)n.children=n.children.filter(n=>nodeMap.has(n)).map(n=>nodeMap.get(n));delete n.camera;return n}),skins:old.skins.map(s=>({...structuredClone(s),joints:s.joints.map(n=>nodeMap.get(n)),...(s.skeleton===undefined?{}:{skeleton:nodeMap.get(s.skeleton)})})),meshes:meshIds.map(id=>{const mesh=structuredClone(old.meshes[id]);mesh.extras={...mesh.extras,forgeSlot:collarMeshes.has(id)?'HELMET':slotByObjectId.get(meta.meshes[id].objectId)||mesh.extras?.forgeSlot};return mesh}),materials:[],animations:[],buffers:[{byteLength:0}],bufferViews:[],accessors:[]};
  if(hasPowerFist&&includeAssemblyGauntlet){
   const retainedObjectIds=new Set(nativeParts.filter(part=>part.slot!=='RIGHT_GAUNTLET').flatMap(part=>part.option.resolvedObjectIds));
   for(const node of g.nodes){
    if(node.mesh===undefined||node.extras?.forgeSlot!=='RIGHT_GAUNTLET'||retainedObjectIds.has(node.extras.sourceObjectId))continue;
    node.extras.forgeAssemblyOnly=true;
    g.meshes[node.mesh].extras.forgeAssemblyOnly=true;
   }
  }
  const chunks=[],views=new Map(),accessors=new Map();let length=0;
  function addView(data,target){const pad=(-length)&3;if(pad){chunks.push(Buffer.alloc(pad));length+=pad}const id=g.bufferViews.length;g.bufferViews.push({buffer:0,byteOffset:length,byteLength:data.length,...(target?{target}:{})});chunks.push(data);length+=data.length;return id}
  function view(id){if(views.has(id))return views.get(id);const v=old.bufferViews[id],n=addView(bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength),v.target);if(v.byteStride)g.bufferViews[n].byteStride=v.byteStride;views.set(id,n);return n}
  function acc(id){if(accessors.has(id))return accessors.get(id);const a=structuredClone(old.accessors[id]);if(a.sparse)throw Error('Sparse accessors not supported');a.bufferView=view(a.bufferView);const n=g.accessors.length;g.accessors.push(a);accessors.set(id,n);return n}
  function floats(values,type,count,min,max){const b=Buffer.alloc(values.length*4);values.forEach((v,i)=>{if(!Number.isFinite(v))throw Error('Nonfinite animation value');b.writeFloatLE(v,i*4)});const id=g.accessors.length;g.accessors.push({bufferView:addView(b),componentType:5126,count,type,...(min?{min}:{}),...(max?{max}:{})});return id}
  // The detachable mount can sit deeper beneath a shallower casting. Only the
  // bind positions change: the native joint weights, normals and material carry across.
  function fittedCupPosition(index,fit){
   const {anchor,scale}=fit;
   if(!Array.isArray(anchor)||anchor.length!==3||!anchor.every(Number.isFinite)||!(scale>0&&scale<=1))throw Error('Invalid fitted shoulder mount');
   const source=readGraftAccessor(old,bin,index);
   const positions=new Float32Array(source.accessor.count*3),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
   for(let vertex=0;vertex<source.accessor.count;vertex++){
    for(let axis=0;axis<3;axis++){
     const at=vertex*3+axis;
     positions[at]=anchor[axis]+(source.read(vertex,axis)-anchor[axis])*scale;
     min[axis]=Math.min(min[axis],positions[at]);max[axis]=Math.max(max[axis],positions[at]);
    }
   }
   return floats(positions,'VEC3',source.accessor.count,min,max);
  }
  const materials=new Map(),decalTextures=new Map();
  const writeWeapon=weaponSource?createWeaponPrimitiveWriter({output:g,source:weaponSource,weapon,kind,soldier:s,linear,addView,remapAccessor:acc}):null;
  for(let mi=0;mi<g.meshes.length;mi++){
   const mesh=g.meshes[mi],record=meta.meshes[meshIds[mi]],sourceObjectId=record.objectId,decal=decalByObjectId.get(sourceObjectId),weaponMesh=record.forgeWeaponSourceMesh;
   const weaponPrimitives=[];
   for(const [pi,p] of mesh.primitives.entries()){
    if(weaponMesh===undefined&&p.indices!==undefined)p.indices=acc(p.indices);
    const attributes=Object.entries(p.attributes).filter(([name])=>weaponMesh===undefined||!name.startsWith('COLOR_'));
    const cupFit=shoulderSocketFits.get(slotByObjectId.get(sourceObjectId)+'/'+mesh.name);
    p.attributes=Object.fromEntries(attributes.map(([k,v])=>[
     k.startsWith('COLOR_')?'_SM2_'+k:k,cupFit && k==='POSITION'?fittedCupPosition(v,cupFit):acc(v)
    ]));
    if(p.targets)p.targets=p.targets.map(t=>Object.fromEntries(Object.entries(t).map(([k,v])=>[k,acc(v)])));

    if(weaponMesh!==undefined){
     weaponPrimitives.push(...writeWeapon(weaponMesh,pi,p));
     continue;
    }
    const key=(decal?'decal|'+decal.slot+'|'+decal.decalId:p.material+'|'+mesh.name);
    if(!materials.has(key)){
     materials.set(key,g.materials.length);
     if(decal){
      let texture=decalTextures.get(decal);
      if(texture===undefined){g.images??=[];g.textures??=[];g.samplers??=[{...NATIVE_DECAL_SAMPLER}];const image=g.images.length;g.images.push({name:decal.decalId,bufferView:addView(decal.png),mimeType:'image/png'});texture=g.textures.length;g.textures.push({source:image,sampler:0});decalTextures.set(decal,texture)}
      g.materials.push({name:'Iron Hands / '+decal.decalId,pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],baseColorTexture:{index:texture,texCoord:0},metallicFactor:0,roughnessFactor:.65},alphaMode:'BLEND',doubleSided:false,extras:{forgeDecal:true,forgeSlot:decal.slot,nativeUV0:true,sourceDecal:decal.decalId,diagnostics:decal.diagnostics}});
     }else g.materials.push(prototypeMaterial(old.materials[p.material],mesh.extras?.forgeLeftBionic?'preview_steel '+mesh.name:mesh.name,s,mesh.extras?.forgeSlot));
    }
    p.material=materials.get(key);
   }
   if(weaponMesh!==undefined)mesh.primitives=weaponPrimitives;
  }

  for(const skin of g.skins)skin.inverseBindMatrices=acc(skin.inverseBindMatrices);
  if(clip){const times=clip.times.map(t=>t*100/motion.speedPct),timeAcc=floats(times,'SCALAR',clip.frameCount,[0],[times.at(-1)]),animation={name:'SM2 '+motion.gait+' '+motion.stance,samplers:[],channels:[],extras:{sourceSHA256:clip.sourceSha256,sourceFPS:clip.fps,sourceFrames:clip.frameCount,speedPct:motion.speedPct,inPlace:true,bindingPolicy:binding.bindingPolicy,preservedLocalBindChannels:binding.inheritedOnlyChannels,missingControls:missing}};
   for(const channel of matched){const node=g.nodes[nodeMap.get(byName.get(channel.name))];if(node.matrix){const m=new Matrix4().fromArray(node.matrix),p=new Vector3(),q=new Quaternion(),scale=new Vector3();m.decompose(p,q,scale);const restored=new Matrix4().compose(p,q,scale);if(Math.max(...m.elements.map((x,i)=>Math.abs(x-restored.elements[i])))>1e-5)throw Error('Bone matrix cannot be represented as TRS');node.translation=p.toArray();node.rotation=q.toArray();node.scale=scale.toArray();delete node.matrix}for(const [prop,type,values]of [['translation','VEC3',channel.positions],['rotation','VEC4',channel.rotations]]){const sampler=animation.samplers.length;animation.samplers.push({input:timeAcc,output:floats(values.flat(),type,clip.frameCount),interpolation:'LINEAR'});animation.channels.push({sampler,target:{node:nodeMap.get(byName.get(channel.name)),path:prop}})}}g.animations.push(animation)}
  if(!clip)delete g.animations;
  if(customHelmet&&customHelmet.coordinateSpace!=='frame-world'){
   if((c.forgeBodyFrame?.sourceActorScale??1)!==customHelmet.sourceActorScale)throw Error('Custom STL actor scale mismatch: '+customHelmet.id);
   const connector=customHelmet.neckConnector?loadGLB(path.join(dataRoot,customHelmet.neckConnector.glb)):null;
   g.asset.extras.forgeCustomSTL=graftCustomStlHelmet(g,customHelmet,loadGLB(path.join(dataRoot,customHelmet.glb)),connector,addView);
   for(const material of g.materials)if(material.extras?.forgeCustomSTLArmour){
    const look=resolveAppearance(s,'HELMET','armor');material.pbrMetallicRoughness.baseColorFactor=[...linear(look.color),1];
   }
  }
  for(const part of fittedParts){
   if((c.forgeBodyFrame?.sourceActorScale??1)!==part.sourceActorScale)throw Error('Custom STL actor scale mismatch: '+part.id);
   const detail=graftFittedStlPart(g,part,fittedModels.get(part.id),addView);
   (g.asset.extras.forgeFittedSTL??=[]).push(detail);
   if(part.slot==='HELMET')g.asset.extras.forgeCustomSTL=detail;
  }
  for(const material of g.materials){
   if(!material.extras?.forgeCustomSTLArmour||!material.extras.forgeSlot)continue;
   const look=resolveAppearance(s,material.extras.forgeSlot,'armor');
   Object.assign(material.pbrMetallicRoughness,{baseColorFactor:[...linear(look.color),1],metallicFactor:look.metallic,roughnessFactor:look.roughness});
  }
  g.buffers[0].byteLength=length;
  applyBodyFrameScale(g,c.forgeBodyFrame);
  if(g.meshes.some(m=>m.primitives.some(p=>p.extensions?.FB_ngon_encoding)))g.extensionsUsed=[...new Set([...(g.extensionsUsed||[]),'FB_ngon_encoding'])];
  const json=Buffer.from(JSON.stringify(g)),jp=Buffer.concat([json,Buffer.alloc((-json.length)&3,32)]),payload=Buffer.concat([...chunks,Buffer.alloc((-length)&3)]),h=Buffer.alloc(20),bh=Buffer.alloc(8),total=28+jp.length+payload.length;
  h.writeUInt32LE(0x46546c67,0);h.writeUInt32LE(2,4);h.writeUInt32LE(total,8);h.writeUInt32LE(jp.length,12);h.writeUInt32LE(0x4e4f534a,16);bh.writeUInt32LE(payload.length,0);bh.writeUInt32LE(0x004e4942,4);
  const name='soldier-'+String(index+1).padStart(2,'0')+'-'+hash(JSON.stringify(s)).slice(0,12)+'.glb',target=path.join(out,name),output=Buffer.concat([h,jp,bh,payload]);fs.writeFileSync(target,output);
  const vertices=g.meshes.reduce((total,mesh)=>{
   const positions=mesh.primitives.map(p=>p.attributes.POSITION);
   const buffers=kind&&mesh.extras?.[kind.marker]?new Set(positions):positions;
   for(const accessor of buffers)total+=g.accessors[accessor].count;
   return total;
  },0);
  files.push({id:s.id,role:s.role,file:name,sha256:hash(output),classId:s.classId,source:c.tpl,sourceVersion:5,crossClassGrafts:graftDiagnostics,servoStartupPose:servoSummary,...(weapon?{[kind.field]:weapon.id}:{}),...(customHelmet?{customSTL:g.asset.extras.forgeCustomSTL}:{}),sourceObjectIds:[...objectIds],meshes:g.meshes.length,vertices,motion:clip?motion:null,sourceClipSHA256:clip?.sourceSha256});
 }
 const result={schema:'iron-hands-forge-build-v1',recipe,files,materialStatus:'Preview armour materials; native-UV Iron Hands decals are locally baked and embedded; game PBR and secondary physics remain separate',createdAt:new Date().toISOString()};fs.writeFileSync(path.join(out,'build-manifest.json'),JSON.stringify(result,null,2));return result;
}
if(import.meta.main ?? (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))){try{const args=process.argv.slice(2),o={};for(let i=0;i<args.length;i++){if(!['--recipe','--code','--data-root','--out'].includes(args[i]))throw Error('Unknown argument '+args[i]);o[args[i].slice(2)]=args[++i]}if(!o['data-root']||!o.out||!o.recipe&&!o.code)throw Error('Usage: --recipe FILE or --code IHF1... --data-root FOLDER --out FOLDER');const recipe=o.code?await decodeRecipe(o.code):normalizeRecipe(read(o.recipe));const result=await buildRecipe(recipe,{dataRoot:o['data-root'],out:o.out});console.log(JSON.stringify({ok:true,files:result.files.map(f=>f.file),out:path.resolve(o.out)}))}catch(e){console.error(e.message);process.exitCode=1}}
