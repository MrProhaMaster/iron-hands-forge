import {clearRetiredGrooming} from '/shared/part-exclusions.mjs';
import {hasPartGeometry} from '/shared/part-geometry.mjs';
import {deduplicateOptionsByName} from '/shared/option-list.mjs';
import {bodyFrameTemplate} from '/shared/body-frame-template.mjs';
import {restoreFactionOutfit} from '/shared/faction-outfit.mjs';
import {isShieldOption} from '/shared/shield-options.mjs';
import {armourSlotGroups} from '/shared/armour-slots.mjs';
import {HERALDRY_SLOTS,heraldryOptions,heraldryCompatibility,applyHeraldryChoice} from '/shared/heraldry-options.mjs';
import {classLabel,slotLabel,optionLabel} from '/shared/ui-labels.mjs';
import {motionPreviewChannels,classHasPreviewMotion} from '/shared/motion-policy.mjs';
import {createEightInfluenceSkinning} from '/shared/eight-influence-skinning.mjs';
import {resolveAppearance,classifyMaterialRole} from '/shared/appearance.mjs';
import {resolveWeaponAppearance} from '/shared/weapon-appearance.mjs';
import {createAssemblyStage} from './assembly-stage.js';
import {isEquippedWeaponMesh} from './weapon-profile.js';
import {attachForgeTools} from './forge-tools.js';
import {filterServoMotionChannels} from '/shared/servo-motion-policy.mjs';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
const $=id=>document.getElementById(id),QA=new URLSearchParams(location.search).get('inspect')==='1';
const eightInfluenceSkinning=createEightInfluenceSkinning(THREE);
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(32,1,.01,100);
const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;$('stage').append(renderer.domElement);
const environment=new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(),.04).texture;scene.environment=environment;
scene.add(new THREE.HemisphereLight(0xd5e7ff,0x1c2530,2));const key=new THREE.DirectionalLight(0xf2f5ff,3.3);key.position.set(-3,6,5);key.castShadow=true;key.shadow.mapSize.set(1024,1024);scene.add(key);const rim=new THREE.DirectionalLight(0xb3d0f0,2.5);rim.position.set(2,3,-4);scene.add(rim);
const floor=new THREE.Mesh(new THREE.CircleGeometry(3,80),new THREE.MeshStandardMaterial({color:0x182127,roughness:.76,metalness:.08}));floor.rotation.x=-Math.PI/2;floor.position.y=-.018;floor.receiveShadow=true;scene.add(floor);
const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.target.set(0,1.35,0);controls.minDistance=.4;controls.maxDistance=14;
let dirty=true,model=null,catalog=null,classes=[],currentClass=null,category='HELMET',loadSerial=0,page=0;
let mixer=null,walkAction=null,walkPlaying=false,walkRest=[],walkData=null,walkSerial=0,lastFrame=performance.now(),previewTimer;
const assemblyStage=createAssemblyStage(renderer,scene,camera,controls,floor);
let viewingMotion=false;
const calibrations=new Map(),walkCache=new Map();
let libraryContext='';
let cardImages={};
let soldiers=[{id:'IH-1',role:'Iron Hands marine',classId:'PVE_PVP_SOLDIER',selection:{},paint:{armor:'#171B22',metal:'#B3BDC9',lenses:'#EE291C'},appearance:{colors:{trim:'#B3BDC9',cloth:'#51483C',beard:'#51483C'},finish:{metallic:false,roughness:.55},parts:{},decals:{}}}];
const soldier=()=>soldiers[0];
const setStatus=t=>$('status').textContent=t;
async function post(url,value){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});const v=await r.json();if(!r.ok)throw Object.assign(Error(v.error||'The action failed.'),{status:r.status});return v}
function appearance(){return soldier().appearance??={}}
function usable(o){return !o.forgeUnavailable&&!(o.equipmentActorMeshes?.length&&!o.meshes?.length)&&(!o.meshes?.length||!!o.resolvedObjectIds?.length||!!o.forgeCrossClass||!!o.forgeBionic||!!o.forgeAstartes)}
function currentSlot(){return currentClass?.slots.find(s=>s.id===category)}
function frameFaction(frame){return frame?.faction||'loyalist'}
function selectedOption(slot){return slot?.options.find(o=>o.id===soldier().selection[slot.id])}
function roleFor(mesh,mat){return mesh.userData.forgeRole||mat.userData?.forgeRole||classifyMaterialRole(mat.userData?.sourceMaterial||mat.name,mesh.userData.sourceName||mesh.name)}
function recipe(){return{schema:'iron-hands-forge',version:1,kind:'soldier',catalog:{game:'SM2',build:String(catalog.gameBuild||'unknown')},soldiers:[structuredClone(soldier())]}}
let draftTimer;function persist(){if(QA)return;clearTimeout(draftTimer);draftTimer=setTimeout(()=>post('/api/draft',{soldiers}).catch(e=>setStatus(e.message)),350)}
function showSoldiers(){$('soldiers').replaceChildren();const b=document.createElement('button');b.type='button';b.textContent='SINGLE MARINE WORKSPACE';b.setAttribute('aria-pressed','true');$('soldiers').append(b);$('unit-name').value=soldier().role}
function ensureSelection(){
 clearRetiredGrooming(soldier().selection,currentClass);
 const next={};for(const slot of currentClass.slots){
  const selectedId=soldier().selection[slot.id],sameFrameAlias=typeof selectedId==='string'&&selectedId.startsWith('forge:'+currentClass.id+':')?selectedId.slice(('forge:'+currentClass.id+':').length):null;
  const prior=slot.options.find(o=>(o.id===selectedId||o.id===sameFrameAlias)&&usable(o));
  let fallback=slot.options.find(o=>o.id===currentClass.initialSelection?.[slot.id]&&usable(o))||slot.options.find(usable);
  if(!prior&&frameFaction(currentClass)==='loyalist'&&!currentClass.forgeBodyFrame&&slot.id==='HELMET')fallback=slot.options.find(o=>!o.forgeCrossClass&&/helmet_.*common_01$/.test(o.id)&&usable(o))||fallback;
  if(prior||fallback)next[slot.id]=(prior||fallback).id;
 }
 soldier().selection=next;
}
async function refreshCatalog(){
 const [r, thumbnails]=await Promise.all([fetch('/api/catalog',{cache:'no-store'}),loadCardImages()]);
 cardImages=thumbnails;
 if(!r.ok)throw Error('The local armour catalogue is unavailable.');catalog=await r.json();
 const context=JSON.stringify([catalog.dataRoot,catalog.registryFingerprint,catalog.cosmeticsRevision,catalog.motionRevision,catalog.meleeRevision,catalog.firearmRevision,(catalog.manifest.assets||[]).map(a=>[a.asset,a.assetRevision])]);if(context!==libraryContext){libraryContext=context;calibrations.clear();walkCache.clear();++loadSerial;++walkSerial;}
 const available=new Set((catalog.manifest.assets||[]).filter(a=>a.transformValidation==='passed').map(a=>a.asset));
 classes=(catalog.armor.classes||[]).filter(c=>c.available&&available.has(c.tpl));
 return classes;
}
function syncFrameControls(){
 const faction=frameFaction(currentClass);
 const frames=classes.filter(frame=>frameFaction(frame)===faction);
 $('body-class').replaceChildren(...frames.map(frame=>new Option(classLabel(frame.id,frame.label),frame.id)));
 $('body-class').value=currentClass.id;
 $('body-class').disabled=frames.length<2;
 $('faction-switch').disabled=false;
 for(const radio of $('faction-switch').elements){
  radio.checked=radio.value===faction;
  radio.disabled=!classes.some(frame=>frameFaction(frame)===radio.value);
 }
 const chaos=faction==='chaos';
 for(const option of $('part-source').options){
  option.hidden=option.disabled=chaos&&['iron-hands','custom-stl'].includes(option.value);
 }
 if($('part-source').selectedOptions[0]?.disabled)$('part-source').value='all';
 $('iron-hands-heraldry').hidden=chaos;
 $('apothecary-white').hidden=!catalog?.cosmetics?.armourPaintPresets?.Apothecary_White;
 $('catalog-info').textContent=frames.length+(chaos?' Chaos':' Loyalist')+' body frame'+(frames.length===1?'':'s');
}
function switchFrame(frameId){
 page=0;
 $('part-search').value='';
 $('part-source').value='all';
 resetWalk();
 chooseClass(frameId,{resetCamera:true,applyTemplate:true}).catch(e=>{syncFrameControls();setStatus(e.message)});
}
function loader(){return new GLTFLoader().register(eightInfluenceSkinning.loaderPlugin)}
function dispose(root){root?.traverse(o=>{if(o.isMesh){eightInfluenceSkinning.disposeMesh(o);o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material]){for(const k of ['map','normalMap','roughnessMap','metalnessMap'])m[k]?.dispose();m.dispose()}}})}
function allMeshes(root){const rows=[];root?.traverse(o=>{if(o.isMesh)rows.push(o)});return rows}
function marineBounds(){
 const box=new THREE.Box3();
 for(const mesh of allMeshes(model)){
  if(!['MELEE_WEAPON','FIREARM'].includes(mesh.userData.forgeSlot))box.union(new THREE.Box3().setFromObject(mesh));
 }
 return box;
}
function visibleBox(){const box=new THREE.Box3();for(const mesh of allMeshes(model))if(mesh.visible)box.union(new THREE.Box3().setFromObject(mesh));return box}
function fitView(){assemblyStage.faceFront();dirty=true;if(assemblyStage.frame(new THREE.Vector3(.22,.17,1)))return;controls.target.set(0,1.35,0);camera.position.set(3.2,2.55,6.4);controls.update();dirty=true}
function focusPart(){const box=new THREE.Box3();for(const m of allMeshes(model))if(m.userData.forgeSlot===category&&m.visible)box.union(new THREE.Box3().setFromObject(m));if(box.isEmpty())return;const center=box.getCenter(new THREE.Vector3()),radius=Math.max(box.getSize(new THREE.Vector3()).length(),.25);controls.target.copy(center);camera.position.copy(center).add(new THREE.Vector3(radius*.4,radius*.2,radius*1.8));controls.update();dirty=true}
function updateVisibility(){
 const isolated=$('isolate').checked;
 for(const mesh of allMeshes(model)){
  const matchesSlot=!isolated||mesh.userData.forgeSlot===category;
  mesh.visible=matchesSlot && (isEquippedWeaponMesh(mesh)?viewingMotion:!mesh.userData.forgeAssemblyOnly||!viewingMotion);
 }
 assemblyStage.setMode(!viewingMotion,isolated);
 dirty=true;
}
function setMotionView(active){
 if(viewingMotion===active)return;
 viewingMotion=active;
 updateVisibility();
}
function updatePaint(){
 for(const mesh of allMeshes(model))for(const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
  if(mat.userData.forgeWeaponRole){
   const look=resolveWeaponAppearance(soldier(),mat.userData.forgeWeaponRole);
   mat.color.set(look.color);
   mat.metalness=look.metallic;
   mat.roughness=look.roughness;
   mat.wireframe=$('wireframe').checked;
   continue;
  }
  if(mat.userData.forgeCustomSTL){
   mat.wireframe=$('wireframe').checked;
   if(mat.userData.forgeCustomSTLArmour){
    const look=resolveAppearance(soldier(),mat.userData.forgeSlot||'HELMET','armor');
    mat.color.set(look.color);
    if(mat.userData.forgeSlot){mat.metalness=look.metallic;mat.roughness=look.roughness}
   }
   continue;
  }
  if(mat.userData.forgeDecal||mesh.userData.forgeDecal||mat.userData.forgeInvisibleDecal)continue;
  const role=roleFor(mesh,mat),look=resolveAppearance(soldier(),mesh.userData.forgeSlot||'',role);
  mat.color.set(look.color);mat.metalness=look.metallic;mat.roughness=look.roughness;mat.opacity=look.opacity;mat.transparent=look.opacity<1;mat.depthWrite=look.opacity===1;mat.wireframe=$('wireframe').checked;
  if(look.emissive){mat.emissive.set(look.emissive);mat.emissiveIntensity=1}
 }
 for(const [id,k]of [['armor-color','armor'],['metal-color','metal'],['lens-color','lenses']])$(id).value=soldier().paint[k];
 $('finish-metallic').checked=!!soldier().appearance?.finish?.metallic;$('finish-roughness').value=soldier().appearance?.finish?.roughness??.48;$('finish-roughness-value').value=Number($('finish-roughness').value).toFixed(2);
 const part=soldier().appearance?.parts?.[category];$('part-color').value=part?.armor||soldier().paint.armor;$('part-metallic').checked=part?.metallic??$('finish-metallic').checked;$('part-paint-state').textContent=part?'Custom paint for '+slotLabel(category):'Using global paint';dirty=true;
}
async function chooseClass(classId,{resetCamera=false,applyTemplate=false}={}){
 const next=classes.find(c=>c.id===classId);
 if(!next)throw Error('The body frame is unavailable in this armour library: '+classId);
 const factionChanged=currentClass&&frameFaction(currentClass)!==frameFaction(next);
 clearTimeout(previewTimer);
 if(applyTemplate){
  Object.assign(soldier(),bodyFrameTemplate(next,soldier()));
  delete soldier().shieldMount;
  if(factionChanged&&['Iron Hands marine','Chaos Space Marine'].includes(soldier().role)){
   soldier().role=frameFaction(next)==='chaos'?'Chaos Space Marine':'Iron Hands marine';
   $('unit-name').value=soldier().role;
  }
 }
 if(factionChanged){
  if(model){model.visible=false;dirty=true}
  $('part-search').value='';$('part-source').value='all';page=0;
 }
 currentClass=next;soldier().classId=currentClass.id;
 if(!applyTemplate)restoreFactionOutfit(soldier(),currentClass);
 if(!classHasPreviewMotion(catalog.motionBindings,currentClass.id))delete soldier().motion;
 restoreMotionControls();
 $('body-label').textContent=classLabel(currentClass.id,currentClass.label);syncFrameControls();ensureSelection();
 if(!currentClass.slots.some(s=>s.id===category))category=currentClass.slots[0].id;
 showCategories();showOptions();syncHeraldry();await loadModel({resetCamera});persist();
}
async function loadModel({resetCamera=false}={}){
 const serial=++loadSerial,context=libraryContext;$('loading').hidden=false;$('loading').textContent='Assembling selected armour locally...';$('walk-play').disabled=true;
 const wasPlaying=walkPlaying,wasViewingMotion=viewingMotion,phase=walkAction?.time||0;
 try{
  const preview=await post('/api/preview',{recipe:recipe()});if(serial!==loadSerial||context!==libraryContext)return;
  const gltf=await loader().loadAsync(preview.url);if(serial!==loadSerial||context!==libraryContext){dispose(gltf.scene);return}
  const next=gltf.scene;next.userData.servoPoseApplied=(gltf.parser.json.nodes||[]).some(n=>n.extras?.forgeServoStartupPose===true);next.updateMatrixWorld(true);
  next.traverse(o=>{if(o.isSkinnedMesh){o.frustumCulled=false;eightInfluenceSkinning.prepareMesh(o)}if(o.isMesh){const extras=gltf.parser.json.meshes?.[gltf.parser.associations.get(o)?.meshes]?.extras;
    o.userData.forgeSlot=o.userData.forgeSlot||extras?.forgeSlot||o.parent?.userData.forgeSlot||'';
    o.userData.forgeAssemblyOnly=Boolean(o.userData.forgeAssemblyOnly||extras?.forgeAssemblyOnly||o.parent?.userData.forgeAssemblyOnly);o.userData.sourceName=o.userData.source_name||o.name;o.castShadow=true;o.receiveShadow=true;for(const m of Array.isArray(o.material)?o.material:[o.material]){m.userData.sourceMaterial=m.userData.sourceMaterial||m.name;m.userData.forgeDecal=!!m.userData.forgeDecal||(!m.userData.forgeCustomSTL&&!!m.map)}}});
  if(mixer){mixer.stopAllAction();mixer.uncacheRoot(model);mixer=null}walkAction=null;walkRest=[];walkPlaying=false;if(model){model.removeFromParent();dispose(model)}model=next;scene.add(model);
  let calibration=calibrations.get(currentClass.id);
  if(calibration){model.rotation.x=calibration.rotation;model.scale.setScalar(calibration.scale);model.position.copy(calibration.position)}
  else{
   let box=marineBounds(),size=box.getSize(new THREE.Vector3()),rotation=size.z>size.y*1.5?-Math.PI/2:0;model.rotation.x=rotation;model.updateMatrixWorld(true);box=marineBounds();const height=box.max.y-box.min.y,scale=height>0?2.7*(currentClass.forgeBodyFrame?.sourceActorScale??1)/height:1;model.scale.setScalar(scale);model.updateMatrixWorld(true);box=marineBounds();const center=box.getCenter(new THREE.Vector3());model.position.set(-center.x,-box.min.y,-center.z);calibrations.set(currentClass.id,{rotation,scale,position:model.position.clone()});
  }
  model.updateMatrixWorld(true);const changedWeapon=assemblyStage.setModel(model,marineBounds);updateVisibility();updatePaint();if(resetCamera||serial===1)fitView();else if(changedWeapon&&!wasViewingMotion)assemblyStage.frame();
  await setupWalk(serial);if(serial!==loadSerial||context!==libraryContext)return;if(wasViewingMotion&&walkAction){
   setMotionView(true);walkAction.play();mixer.setTime(phase/mixer.timeScale);walkPlaying=wasPlaying;walkAction.paused=!wasPlaying;
   if(wasPlaying)$('walk-play').textContent='Pause';
   updatePhaseLabel();
  }else{setMotionView(false)}
  setStatus('Armour assembled from the local library. Preview and GLB use the same selected geometry.');updateSelectionText();dirty=true;
 }catch(e){if(context!==libraryContext||serial!==loadSerial)return;console.error(e);setStatus('Could not assemble this combination: '+e.message);throw e}
 finally{if(serial===loadSerial)$('loading').hidden=true}
}
function schedulePreview(){clearTimeout(previewTimer);previewTimer=setTimeout(()=>loadModel().catch(()=>{}),280)}
function updateSelectionText(){const option=selectedOption(currentSlot());$('selection').textContent=option?slotLabel(category)+': '+optionLabel(option):''}
const rememberedGroupSlots=new Map();
function chooseCategory(slotId){
 category=slotId;page=0;$('part-search').value='';showCategories();showOptions();updateVisibility();updatePaint();updateSelectionText();
}
function showCategories(){
 const groups=armourSlotGroups(currentClass.slots),active=groups.find(g=>g.slots.some(s=>s.id===category));
 if(active)rememberedGroupSlots.set(active.id,category);
 $('categories').replaceChildren(...groups.map(group=>{const b=document.createElement('button');b.type='button';b.textContent=group.label;b.dataset.groupId=group.id;b.setAttribute('aria-pressed',String(group===active));b.onclick=()=>{const prior=rememberedGroupSlots.get(group.id),slot=group.slots.find(s=>s.id===prior)||group.slots[0];chooseCategory(slot.id)};return b}));
 const host=$('slot-subnav');host.hidden=!active||active.slots.length<2;host.setAttribute('aria-label',(active?.label||'Armour')+' slots');
 host.replaceChildren(...(active?.slots||[]).map(slot=>{const b=document.createElement('button');b.type='button';b.textContent=slotLabel(slot.id,slot.label);b.dataset.slotId=slot.id;b.setAttribute('aria-pressed',String(slot.id===category));b.onclick=()=>chooseCategory(slot.id);return b}));
}

async function loadCardImages(){
 try{
  const response=await fetch('/web/armour-cards/index.json');
  if(response.ok){
   const manifest=await response.json();
   if(manifest.version===1&&manifest.cards)return manifest.cards;
  }
 }catch(error){console.warn('Could not read the local armour card index.',error)}
 return {};
}

function cardIllustration(slot,option){
 const placeholder=document.createElement('div');
 placeholder.className='thumb-empty';
 if(option.forgeUnavailable||!hasPartGeometry(option)){
  placeholder.textContent=option.forgeUnavailable?'Unavailable':'NONE';
  return placeholder;
 }
 placeholder.textContent='Preview unavailable';
 const donor=option.forgeCrossClass;
 const sourceCard=donor && option.forgeSm2Update && cardImages[donor.classId]?.[donor.slotId]?.[donor.optionId];
 const file=sourceCard||cardImages[currentClass.id]?.[slot.id]?.[option.id]||cardImages[currentClass.cardClassId]?.[slot.id]?.[option.id];
 if(typeof file!=='string'||!/^[a-f0-9]{24}\.png$/.test(file))return placeholder;
 const image=document.createElement('img');
 image.alt='';
 image.loading='lazy';
 image.decoding='async';
 image.addEventListener('error',()=>image.replaceWith(placeholder),{once:true});
 image.src='/web/armour-cards/'+file;
 return image;
}

function syncShieldMount(){
 const field=$('shield-mount');
 const mounted=currentClass?.slots.some(slot=>(slot.id===category||category==='BACKPACK')&&isShieldOption(selectedOption(slot)));
 field.hidden=!mounted;
 const position=soldier().shieldMount||'backpack';
 for(const radio of field.elements)radio.checked=radio.value===position;
}
async function changeShieldMount(event){
 const field=$('shield-mount'),marine=soldier(),frame=currentClass;
 const next=event.target.value,previous=marine.shieldMount;
 if(field.hidden||!['arm','backpack'].includes(next)||next===(previous||'backpack'))return;
 marine.shieldMount=next;
 clearTimeout(previewTimer);
 try{
  await loadModel();
  if(soldier()===marine&&currentClass===frame&&marine.shieldMount===next)persist();
 }catch{
  if(soldier()!==marine||currentClass!==frame||marine.shieldMount!==next)return;
  if(previous===undefined)delete marine.shieldMount;
  else marine.shieldMount=previous;
  syncShieldMount();
 }
}
function showOptions(){
 syncShieldMount();
 const slot=currentSlot();if(!slot)return;
 const query=$('part-search').value.trim().toLowerCase(),source=$('part-source').value;
 const filtered=slot.options.filter(o=>(!o.forgeLegacyAlias||o.id===soldier().selection[slot.id])&&(usable(o)||o.forgeUnavailable)&&(!query||(optionLabel(o)+' '+(o.forgeAstartes?' Astartes ':' ')+' '+(o.sourceLabel||'')+o.id+' '+classLabel(o.sourceClassId||o.forgeCrossClass?.classId||currentClass.id)).toLowerCase().includes(query))&&(source==='all'||source==='astartes'&&!!o.forgeAstartes||source==='iron-hands'&&(o.tags?.includes('iron-hands')||/iron_hands|bionic/i.test(o.id))||source==='custom-stl'&&o.tags?.includes('custom-stl')||source==='native'&&!o.forgeCrossClass&&!o.tags?.includes('custom-stl')));
 const rows=deduplicateOptionsByName(filtered,{selectedId:soldier().selection[slot.id]});
 const pageSize=12,totalPages=Math.max(1,Math.ceil(rows.length/pageSize));page=Math.min(page,totalPages-1);
 $('part-heading').textContent=slotLabel(slot.id,slot.label);$('part-count').textContent=rows.length+' variants';$('parts-page').textContent=(page+1)+' / '+totalPages;$('parts-prev').disabled=page===0;$('parts-next').disabled=page+1===totalPages;
 const cards=rows.slice(page*pageSize,(page+1)*pageSize).map(option=>{
  const b=document.createElement('button');b.type='button';b.className='part-card';b.setAttribute('aria-pressed',String(soldier().selection[slot.id]===option.id));b.dataset.optionId=option.id;const unavailable=!!option.forgeUnavailable;b.disabled=unavailable;if(unavailable)b.title=[option.unavailableReason||option.reason||'The source model is unavailable.',...(option.missingSelectors||[])].join('\n');
  b.append(cardIllustration(slot,option));
  const label=document.createElement('span');label.className='label';label.textContent=optionLabel(option);b.append(label);
  const origin=document.createElement('small');origin.textContent=(option.tags?.includes('iron-hands')?'IRON HANDS | ':'')+(option.tags?.includes('custom-stl')?'Custom STL':option.forgeAstartes?'ASTARTES':classLabel(option.sourceClassId||option.forgeCrossClass?.classId||currentClass.id));if(unavailable){const note=document.createElement('small');note.textContent='Unavailable in source';b.append(note);}b.append(origin);
  b.onclick=async()=>{
   const frame=currentClass,marine=soldier(),previous=marine.selection[slot.id];
   if(previous===option.id)return;
   const beforeAppearance=structuredClone(marine.appearance);
   marine.selection[slot.id]=option.id;
   const clearDecal=marine.appearance?.decals?.[slot.id]&&Object.values(HERALDRY_SLOTS).includes(slot.id)&&!heraldryCompatibility(option,slot.id).supported;
   if(clearDecal)delete marine.appearance.decals[slot.id];
   for(const card of $('part-grid').children)card.setAttribute('aria-pressed',String(card===b));
   updateSelectionText();syncHeraldry();syncShieldMount();
   const stillSelected=()=>currentClass===frame&&soldier()===marine&&marine.selection[slot.id]===option.id;
   try{
    await loadModel();if(!stillSelected())return;
    if(clearDecal)setStatus('The selected armour has no editable emblem area. Its painted emblem was cleared.');
    persist();
   }catch{
    if(!stillSelected())return;
    marine.selection[slot.id]=previous;marine.appearance=beforeAppearance;showOptions();syncHeraldry();
   }
  };
  return b;
 });
 $('part-grid').replaceChildren(...cards);$('part-help').textContent=rows.length?'Independent left and right slots. Donor armour is adapted to the selected body frame.':'No matching armour. Try another source or clear the search.';
}
const heraldryGroups=Object.keys(HERALDRY_SLOTS);
const heraldryPlacement={chapter:'Left pauldron',company:'Right pauldron · Iron Hands clan companies',rightChapter:'Right pauldron',leftKnee:'Left greave',rightKnee:'Right greave'};
const paletteChannels=[['color','color','primary'],['secondary','secondaryColor','secondary'],['tertiary','tertiaryColor','tertiary']];
function syncHeraldry(){
 if(frameFaction(currentClass)==='chaos')return;
 const available=heraldryOptions(catalog?.cosmetics?.decals||[]),messages=[];
 for(const name of heraldryGroups){
  const group=available[name],active=soldier().appearance?.decals?.[group.slot],otherRightGroup=name==='company'?'rightChapter':name==='rightChapter'?'company':null;
  const chosen=otherRightGroup&&available[otherRightGroup].options.some(o=>o.id===active?.id)?null:active,slot=currentClass?.slots.find(s=>s.id===group.slot),compatibility=heraldryCompatibility(selectedOption(slot),name);
  const choices=[{id:'',label:'No emblem'},...group.options];
  if(chosen?.id&&!choices.some(d=>d.id===chosen.id)){const source=catalog?.cosmetics?.decals.find(d=>d.id===chosen.id);choices.push({id:chosen.id,label:'Existing emblem — '+(source?.label||chosen.id)})}
  $(name+'-choice').replaceChildren(...choices.map(d=>{const option=document.createElement('option');option.value=d.id;option.textContent=d.label;option.disabled=!!d.id&&!compatibility.supported&&d.id!==chosen?.id;return option}));
  $(name+'-choice').value=chosen?.id||'';$(name+'-choice').disabled=!catalog?.cosmetics?.ready||(!compatibility.supported&&!chosen);
  const selected=group.options.find(option=>option.id===chosen?.id);
  for(const [suffix,key,channel] of paletteChannels){
   const input=$(name+'-'+suffix),defaults=selected?.sourcePatch?selected.classMergedDefaultColoring:null;
   const native=catalog?.cosmetics?.colors?.find(c=>c.id===defaults?.[channel])?.rgba;
   const hex=native?'#'+[native.r,native.g,native.b].map(c=>c.toString(16).padStart(2,'0')).join(''):null;
   input.value=chosen?.[key]||hex||chosen?.color||'#FFFFFF';
   input.title=native&&!chosen?.[key]?defaults[channel]:'';
   input.disabled=!chosen||!catalog?.cosmetics?.ready||!compatibility.supported;
  }
  $(name+'-placement').textContent=heraldryPlacement[name]+(compatibility.supported?'':' · '+compatibility.reason);
  if(!group.complete&&catalog?.cosmetics?.ready)messages.push('Some '+name+' emblems are missing from the selected library.');
 }
 $('decal-help').textContent=!catalog?.cosmetics?.ready?'Connect the included Iron Hands heraldry library.':messages.join(' ')||'Chapter stays on the left pauldron; Company stays on the right. Each emblem has independent colours.';
}
function changeHeraldry(name,changed){
 if(frameFaction(currentClass)==='chaos')return;
 const slot=HERALDRY_SLOTS[name],id=$(name+'-choice').value,existing=soldier().appearance?.decals?.[slot];
 const selected=catalog?.cosmetics?.decals.find(d=>d.id===id);
 const palette={};
 for(const [suffix,key] of paletteChannels)if(!selected?.sourcePatch||changed===suffix)palette[key]=$(name+'-'+suffix).value;
 try{
  const choices=heraldryOptions(catalog?.cosmetics?.decals||[])[name].options;
  if(id&&existing?.id===id&&!choices.some(d=>d.id===id)){appearance().decals[slot]={...existing,...palette}}
  else soldier().appearance=applyHeraldryChoice(soldier().appearance,name,id,palette,catalog?.cosmetics?.decals||[]);
  syncHeraldry();persist();schedulePreview();
 }catch(e){setStatus(e.message);syncHeraldry()}
}

function weaponsForFrame(frame,library){
 return (library||[]).filter(w=>w.faction===frameFaction(frame)&&w.classIds.includes(frame.id));
}
function fillWeaponSelect(select,library,preferred,{poseOnly=false,autoEquip=false}={}){
 const choices=weaponsForFrame(currentClass,library);
 const family=library?.find(w=>w.id===preferred)?.family;
 const options=choices.map(w=>new Option(w.label,w.id));
 const groups=new Map();
 const groupBySlot=poseOnly&&choices.length&&choices.every(w=>['primary','secondary'].includes(w.slot));
 if(groupBySlot){
  for(const [value,label] of [['primary','Primary'],['secondary','Sidearm']]){
   const group=document.createElement('optgroup');group.label=label;
   choices.forEach((w,i)=>{if(w.slot===value)group.append(options[i])});
   if(group.children.length)groups.set(value,group);
  }
 }
 const preferredDefault=groupBySlot?choices.find(w=>w.slot==='primary')||choices[0]:choices[0];
 const chosen=choices.find(w=>w.id===preferred)||choices.find(w=>w.family===family)||preferredDefault;
 select.replaceChildren(...(poseOnly?[new Option('Pose only','')]:[]),...(groupBySlot?groups.values():options));
 select.value=chosen&&(!poseOnly||preferred||autoEquip)?chosen.id:'';
 return choices.length>0;
}
function showWeaponChoices(melee,firearm,autoEquip=false){
 const stance=$('walk-style');
 const hasMelee=fillWeaponSelect($('melee-weapon'),catalog?.meleeWeapons,melee);
 const hasFirearms=fillWeaponSelect($('firearm'),catalog?.firearms,firearm,{poseOnly:true,autoEquip});
 stance.querySelector('option[value="melee"]').disabled=!hasMelee;
 if(!hasMelee&&stance.value==='melee')stance.value='unarmed';
 $('melee-weapon-field').hidden=stance.value!=='melee';
 $('firearm-field').hidden=stance.value!=='armed'||!hasFirearms;
}
function motionState(){
 const stance=$('walk-style').value;
 const m={gait:$('motion-gait').value,stance,speedPct:Math.round(Number($('walk-speed').value)*100),inPlace:true};
 if(stance==='melee')m.meleeWeapon=$('melee-weapon').value;
 if(stance==='armed'&&$('firearm').value)m.firearm=$('firearm').value;
 return m;
}
function restoreMotionControls(){
 const m=soldier().motion||{gait:'walk',stance:'unarmed',speedPct:100};
 $('motion-gait').value=m.gait;$('walk-style').value=m.stance;
 $('walk-speed').value=m.speedPct/100;$('walk-speed-label').value=m.speedPct/100+'x';
 showWeaponChoices(m.meleeWeapon,m.firearm);
 if(soldier().motion)soldier().motion=motionState();
}
async function setupWalk(serial=loadSerial){
 const request=++walkSerial;$('walk-play').disabled=true;$('walk-reset').disabled=true;$('walk-phase').disabled=true;
 const supported=!!model&&classHasPreviewMotion(catalog.motionBindings,currentClass.id);
 for(const id of ['motion-gait','walk-style','walk-speed','melee-weapon','firearm'])$(id).disabled=!supported;
 if(!supported){$('walk-play').textContent='Motion unavailable';return}
 const context=libraryContext,m=motionState();
 const shieldOnArm=m.firearm&&soldier().shieldMount==='arm'&&currentClass.slots.some(slot=>isShieldOption(selectedOption(slot)));
 const cacheKey=[context,currentClass.id,m.gait,m.stance,m.meleeWeapon||m.firearm||'',shieldOnArm?'shield':'',catalog.motionRevision].join('|');
 try{
  let data=walkCache.get(cacheKey);
  if(data)walkCache.delete(cacheKey);
  else{
   const params=new URLSearchParams({classId:currentClass.id,gait:m.gait,style:m.stance});
   if(m.meleeWeapon)params.set('meleeWeapon',m.meleeWeapon);
   if(m.firearm)params.set('firearm',m.firearm);
   if(shieldOnArm)params.set('shieldOnArm','1');
   const response=await fetch('/api/motion?'+params);
   if(!response.ok)throw Error('The local motion clip is unavailable.');
   data=await response.json();
   if(context!==libraryContext||request!==walkSerial)return;
  }
  walkCache.set(cacheKey,data);
  if(walkCache.size>8)walkCache.delete(walkCache.keys().next().value);
  if(serial!==loadSerial||request!==walkSerial)return;
  const nodes=new Map();model.traverse(n=>{if(!nodes.has(n.name)||n.isBone)nodes.set(n.name,n)});const tracks=[];walkRest=[];walkData=data;
  for(const ch of filterServoMotionChannels(motionPreviewChannels(data,data.binding),model.userData.servoPoseApplied,!!m.firearm)){const target=nodes.get(ch.name)||nodes.get(THREE.PropertyBinding.sanitizeNodeName(ch.name));if(!target)continue;const p=ch.positions.flat(),q=ch.rotations.flat();if(!p.every(Number.isFinite)||!q.every(Number.isFinite))throw Error('Invalid motion keyframes');tracks.push(new THREE.VectorKeyframeTrack(target.uuid+'.position',data.times,p),new THREE.QuaternionKeyframeTrack(target.uuid+'.quaternion',data.times,q));walkRest.push({node:target,position:target.position.clone(),quaternion:target.quaternion.clone(),scale:target.scale.clone()})}
  if(tracks.length<100)throw Error('The skeleton does not match the motion clip.');if(mixer){mixer.stopAllAction();mixer.uncacheRoot(model)}
  mixer=new THREE.AnimationMixer(model);mixer.timeScale=m.speedPct/100;walkAction=mixer.clipAction(new THREE.AnimationClip(data.clip,data.duration,tracks));walkAction.setLoop(THREE.LoopRepeat,Infinity);walkPlaying=false;
  $('walk-play').disabled=false;$('walk-reset').disabled=false;$('walk-phase').disabled=false;$('walk-phase').max=data.frameCount-1;$('walk-play').textContent=m.gait==='run'?'Play run':'Play walk';model.userData.walkEvidence={clip:data.clip,frames:data.frameCount,fps:data.fps,bones:walkRest.length};
 }catch(e){if(context!==libraryContext||request!==walkSerial)return;$('walk-play').textContent='Motion unavailable';setStatus(e.message)}
}
function resetWalk(){if(mixer)mixer.stopAllAction();walkPlaying=false;for(const r of walkRest){r.node.position.copy(r.position);r.node.quaternion.copy(r.quaternion);r.node.scale.copy(r.scale)}model?.updateMatrixWorld(true);setMotionView(false);$('walk-phase').value=0;$('walk-phase-label').value='-';$('walk-play').textContent=$('motion-gait').value==='run'?'Play run':'Play walk';dirty=true}
function updatePhaseLabel(){if(!walkAction||!walkData)return;const f=Math.round(walkAction.time/walkData.duration*(walkData.frameCount-1));$('walk-phase').value=f;$('walk-phase-label').value=f+'/'+(walkData.frameCount-1)}
controls.addEventListener('change',()=>dirty=true);new ResizeObserver(()=>{const r=$('stage').getBoundingClientRect();assemblyStage.resize(r.width,r.height);dirty=true}).observe($('stage'));
renderer.setAnimationLoop(()=>{const now=performance.now(),delta=Math.min((now-lastFrame)/1000,.05);lastFrame=now;if(document.hidden)return;if(walkPlaying&&mixer){mixer.update(delta);updatePhaseLabel();dirty=true}if($('spin').checked&&model){assemblyStage.rotate(.003);dirty=true}controls.update();if(dirty){assemblyStage.render(model);dirty=false}});
$('front').onclick=()=>{assemblyStage.faceFront();dirty=true;if(assemblyStage.frame(new THREE.Vector3(0,.10,1)))return;camera.position.set(0,1.5,6.7);controls.target.set(0,1.35,0);controls.update();dirty=true};$('back').onclick=()=>{assemblyStage.faceFront();dirty=true;if(assemblyStage.frame(new THREE.Vector3(0,.10,-1)))return;camera.position.set(0,1.5,-6.7);controls.target.set(0,1.35,0);controls.update();dirty=true};$('fit').onclick=fitView;$('focus').onclick=focusPart;$('isolate').onchange=updateVisibility;$('wireframe').onchange=updatePaint;
$('body-class').onchange=()=>switchFrame($('body-class').value);
$('shield-mount').onchange=changeShieldMount;
$('faction-switch').onchange=event=>{
 const faction=event.target.value;
 if(faction===frameFaction(currentClass))return;
 const frames=classes.filter(frame=>frameFaction(frame)===faction);
 const nativeId=frame=>frame.id.replace(/^CHAOS_/,'');
 const next=frames.find(frame=>nativeId(frame)===nativeId(currentClass))||frames[0];
 if(next)switchFrame(next.id);
};
$('part-search').oninput=()=>{page=0;showOptions()};$('part-source').onchange=()=>{page=0;showOptions()};$('parts-prev').onclick=()=>{page--;showOptions()};$('parts-next').onclick=()=>{page++;showOptions()};
$('unit-name').onchange=()=>{soldier().role=$('unit-name').value.trim()||(frameFaction(currentClass)==='chaos'?'Chaos Space Marine':'Iron Hands marine');$('unit-name').value=soldier().role;persist()};
$('walk-play').onclick=()=>{if(!walkAction)return;walkPlaying=!walkPlaying;if(walkPlaying){setMotionView(true);walkAction.play();walkAction.paused=false}else walkAction.paused=true;$('walk-play').textContent=walkPlaying?'Pause':$('motion-gait').value==='run'?'Play run':'Play walk';soldier().motion=motionState();persist()};
$('walk-reset').onclick=resetWalk;
async function changeMotion(){
 const previous=soldier().motion;
 showWeaponChoices($('melee-weapon').value,$('firearm').value,previous?.stance!=='armed'&&$('walk-style').value==='armed');
 const next=motionState();
 soldier().motion=next;
 try{
  if(previous?.meleeWeapon!==next.meleeWeapon||previous?.firearm!==next.firearm)await loadModel();
  else{resetWalk();await setupWalk()}
  persist();
 }catch(e){setStatus(e.message)}
}
for(const id of ['motion-gait','walk-style','melee-weapon','firearm'])$(id).onchange=changeMotion;
$('walk-speed').oninput=()=>{if(mixer)mixer.timeScale=Number($('walk-speed').value);$('walk-speed-label').value=$('walk-speed').value+'x';soldier().motion=motionState();persist()};
$('walk-phase').oninput=()=>{if(!walkAction||!mixer)return;setMotionView(true);walkPlaying=false;$('walk-play').textContent=$('motion-gait').value==='run'?'Play run':'Play walk';walkAction.play();walkAction.paused=false;mixer.setTime(Number($('walk-phase').value)/walkData.fps/Math.max(mixer.timeScale,.01));walkAction.paused=true;$('walk-phase-label').value=$('walk-phase').value+'/'+(walkData.frameCount-1);dirty=true};
for(const[id,k]of[['armor-color','armor'],['metal-color','metal'],['lens-color','lenses']])$(id).oninput=()=>{soldier().paint[k]=$(id).value;updatePaint();persist()};
$('apothecary-white').onclick=()=>{
 const preset=catalog.cosmetics.armourPaintPresets.Apothecary_White;
 soldier().paint.armor=preset.color;(appearance().finish??={}).metallic=preset.metallic;
 appearance().finish.roughness=preset.roughness;updatePaint();persist();
};
$('finish-metallic').onchange=()=>{(appearance().finish??={}).metallic=$('finish-metallic').checked;updatePaint();persist()};$('finish-roughness').oninput=()=>{(appearance().finish??={}).roughness=Number($('finish-roughness').value);updatePaint();persist()};
for(const id of ['part-color','part-metallic'])$(id).oninput=()=>{const p=(appearance().parts??={})[category]??={};if(id==='part-color')p.armor=$(id).value;else p.metallic=$(id).checked;updatePaint();persist()};
$('part-paint-reset').onclick=()=>{if(appearance().parts)delete appearance().parts[category];updatePaint();persist()};
for(const name of heraldryGroups)for(const suffix of ['choice','color','secondary','tertiary'])$(name+'-'+suffix).onchange=()=>changeHeraldry(name,suffix);
$('save-roster').onclick=async()=>{try{if(classHasPreviewMotion(catalog.motionBindings,soldier().classId))soldier().motion=motionState();await post('/api/save',{soldiers});setStatus('Marine saved.')}catch(e){setStatus(e.message)}};$('refresh-catalog').onclick=async()=>{try{await refreshCatalog();await chooseClass(soldier().classId)}catch(e){setStatus(e.message)}};
attachForgeTools({getSoldiers:()=>soldiers,getActive:()=>0,getCatalog:()=>catalog||{armor:{classes:[]},manifest:{assets:[]},configured:false},getMotion:motionState,singleWorkspace:true,async reloadCatalog(){await refreshCatalog();await chooseClass(soldier().classId)},async importRecipe(r){const incoming=r.soldiers[0],frame=classes.find(c=>c.id===incoming.classId);
 if(incoming.motion?.stance==='melee'&&(!frame||!weaponsForFrame(frame,catalog.meleeWeapons).some(w=>w.id===incoming.motion.meleeWeapon)))throw Error('This melee weapon is unavailable for the selected body frame.');
 if(incoming.motion?.firearm&&(!frame||!weaponsForFrame(frame,catalog.firearms).some(w=>w.id===incoming.motion.firearm)))throw Error('This firearm is unavailable for the selected body frame.');
 soldiers=[structuredClone(incoming)];showSoldiers();resetWalk();await chooseClass(soldier().classId,{resetCamera:true});persist();if(r.soldiers.length>1)setStatus('The first marine was opened from the legacy squad code. The original code is unchanged.')}});
if(QA){const controlsHost=document.createElement('div');controlsHost.id='qa-inspector';controlsHost.innerHTML='<button id="inspect-pose">Inspect pose</button><pre id="inspect-result"></pre>';$('stage').after(controlsHost);$('inspect-pose').onclick=()=>{
 model?.updateMatrixWorld(true);
 const rows=allMeshes(model).filter(m=>m.visible).map(m=>{m.skeleton?.update();if(m.isSkinnedMesh)m.computeBoundingBox();const box=new THREE.Box3().setFromObject(m);let source=m;while(source.parent&&!Number.isSafeInteger(source.userData.sourceObjectId))source=source.parent;return{name:m.name,source:source.userData.source_name||source.userData.sourceName||m.name,objectId:source.userData.sourceObjectId,slot:m.userData.forgeSlot||source.userData.forgeSlot,vertices:m.geometry.attributes.position.count,bounds:box.getSize(new THREE.Vector3()).toArray(),min:box.min.toArray(),max:box.max.toArray(),influences:m.geometry.attributes.skinIndex1?8:4}});
 $('inspect-result').textContent=JSON.stringify({classId:currentClass?.id,selected:soldier().selection,appearance:soldier().appearance,visibleObjectIds:[...new Set(rows.map(r=>r.objectId).filter(Number.isSafeInteger))],meshes:rows.length,vertices:rows.reduce((n,m)=>n+m.vertices,0),sourceVersion:5,entries:rows,equipmentDisplay:assemblyStage.inspect(),frame:walkAction&&walkData?Math.round(walkAction.time*walkData.fps):0,walk:model?.userData.walkEvidence});
};}
try{const saved=await post('/api/workspace/single',{});if(saved?.soldiers?.length)soldiers=[saved.soldiers[0]];showSoldiers();await refreshCatalog();await chooseClass(soldier().classId,{resetCamera:true})}catch(e){console.error(e);$('loading').textContent=e.message;setStatus(e.message)}
