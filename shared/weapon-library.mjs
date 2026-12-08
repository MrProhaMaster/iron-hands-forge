import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {resolveMotionBinding} from './motion-policy.mjs';

export const meleeEquipment=Object.freeze({
 directory:'assets/customization/melee-v1',schema:'iron-hands-forge-melee-v1',rows:'weapons',
 stance:'melee',field:'meleeWeapon',catalog:'meleeWeapons',slot:'MELEE_WEAPON',marker:'forgeMeleeWeapon',label:'melee weapon',
 carryKey:'meleeCarry',gripsKey:'meleeGrips'
});
export const firearmEquipment=Object.freeze({
 directory:'assets/customization/firearms-v1',schema:'iron-hands-forge-firearms-v1',rows:'firearms',
 stance:'armed',field:'firearm',catalog:'firearms',slot:'FIREARM',marker:'forgeFirearm',label:'firearm',
 carryKey:'firearmCarry',gripsKey:'firearmGrips'
});

export function equipmentForMotion(motion) {
 if(motion?.stance==='melee')return meleeEquipment;
 if(motion?.stance==='armed'&&Object.hasOwn(motion,'firearm'))return firearmEquipment;
 return null;
}
const manifestCache=new Map(),clipCache=new Map(),modelCache=new Map();

function fileRevision(file) {
 try {
  const stat=fs.statSync(file);
  return stat.isFile() && stat.size>0 ? stat.size+':'+stat.mtimeMs : null;
 } catch { return null; }
}

function validModel(file,revision,expected) {
 const cached=modelCache.get(file);
 if(cached?.revision===revision&&cached.expected===expected)return cached.valid;
 const bytes=fs.readFileSync(file);
 const valid=bytes.length>=28&&bytes.readUInt32LE(0)===0x46546c67&&bytes.readUInt32LE(4)===2&&
  bytes.readUInt32LE(8)===bytes.length&&crypto.createHash('sha256').update(bytes).digest('hex')===expected;
 if(modelCache.size>128)modelCache.clear();
 modelCache.set(file,{revision,expected,valid});
 return valid;
}

// Old standalone data libraries can contain geometry and animations installed separately.
function carryFamilies(dataRoot,config,revisions,kind) {
 let available=null;
 for(const gait of ['walk','run']) {
  const relative=config?.[kind.carryKey]?.clips?.[gait]?.output;
  if(typeof relative!=='string'||!/^[\w./-]+$/.test(relative)||relative.split('/').some(part=>!part||part==='..'))return new Set();
  const file=path.join(dataRoot,'assets/animations',relative),revision=fileRevision(file);
  revisions.push(gait+'='+revision);
  if(!revision)return new Set();
  let cached=clipCache.get(file);
  const expectedRevision=config[kind.carryKey].revision;
  if(cached?.revision!==revision||cached?.expectedRevision!==expectedRevision) {
   let families=[];
   try {
    const clip=JSON.parse(fs.readFileSync(file,'utf8'));
    if(clip.channels?.length&&clip.times?.length&&(!expectedRevision||clip[kind.carryKey+'Revision']===expectedRevision)){
     families=Object.keys(clip[kind.gripsKey]||{});
     if(kind===firearmEquipment)families=families.filter(id=>{
      const entry=clip.firearmGrips[id],gait=entry.profile==='rifle'?clip:clip.firearmGaits?.[entry.profile];
      return gait?.channels?.length&&gait.times?.length===gait.frameCount&&clip.firearmHolds?.[entry.poseKey]?.joints;
     });
    }
   } catch { /* An incomplete optional carry file cannot provide a selectable weapon. */ }
   cached={revision,expectedRevision,families:new Set(families)};
   if(clipCache.size>32)clipCache.clear();
   clipCache.set(file,cached);
  }
  available=available?new Set([...available].filter(id=>cached.families.has(id))):cached.families;
 }
 return available;
}

export function loadWeaponLibrary(dataRoot,config,kind) {
 const root=path.resolve(dataRoot,kind.directory),manifest=path.join(root,'manifest.json');
 const stamp=fileRevision(manifest);
 if(!stamp)return {weapons:[],revision:'missing'};
 let cached=manifestCache.get(manifest);
 if(cached?.stamp!==stamp) {
  const source=JSON.parse(fs.readFileSync(manifest,'utf8'));
  if(source.schema!==kind.schema||source.version!==1||!Array.isArray(source[kind.rows]))throw Error('Invalid local '+kind.label+' manifest');
  cached={stamp,rows:source[kind.rows]};
  if(manifestCache.size>32)manifestCache.clear();
  manifestCache.set(manifest,cached);
 }
 const weapons=[],revisions=[stamp],seen=new Set(),realRoot=fs.realpathSync(root);
 for(const row of cached.rows) {
  const baseId=row.faction+'-'+row.family;
  const variantOk=row.variant===undefined?row.id===baseId:
   typeof row.variant==='string'&&/^\w+$/.test(row.variant)&&row.id===baseId+'--'+row.variant&&config?.weaponVariants?.[row.id]===baseId;
  if(!['loyalist','chaos'].includes(row.faction)||!/^\w+$/.test(row.family)||!variantOk||seen.has(row.id))throw Error('Invalid '+kind.label+' identity');
  if(kind===firearmEquipment&&(!Array.isArray(row.classIds)||row.classIds.some(id=>typeof id!=='string')||typeof row.socket!=='string'||!row.socket))throw Error('Missing firearm class or mounting data: '+row.id);
  seen.add(row.id);
  if(typeof row.file!=='string'||!/^[-\w./]+\.glb$/i.test(row.file)||row.file.split('/').some(v=>!v||v==='.'||v==='..'))throw Error('Invalid '+kind.label+' model path');
  const file=path.resolve(root,row.file),revision=fileRevision(file);
  revisions.push(row.id+'='+revision);
  if(!revision)continue;
  if(!fs.realpathSync(file).startsWith(realRoot+path.sep))throw Error('Model is outside the equipment library');
  if(validModel(file,revision,row.sha256))weapons.push({...row,modelPath:file});
 }
 const families=carryFamilies(dataRoot,config,revisions,kind);
 return {weapons:weapons.filter(weapon=>families.has(kind===firearmEquipment?(config?.weaponVariants?.[weapon.id]||weapon.id):weapon.family)),revision:revisions.join('|')};
}

function compatible(weapon,frame) {
 return !!frame?.available && weapon.faction===frame.faction && (!weapon.classIds || weapon.classIds.includes(frame.id));
}

export function weaponCatalog(library,registry,config,kind) {
 return library.weapons.map(weapon=>{
  const classIds=registry.classes.filter(frame=>{
   if(!compatible(weapon,frame))return false;
   try {for(const gait of ['walk','run'])resolveMotionBinding(config,frame.id,gait,kind.stance,weapon.id);return true} catch {return false}
  }).map(c=>c.id);
  return {id:weapon.id,label:weapon.label,family:weapon.family,faction:weapon.faction,classIds,...(kind===firearmEquipment&&weapon.slot?{slot:weapon.slot}:{})};
 }).filter(row=>row.classIds.length);
}

export function resolveEquippedWeapon(weapons,frame,motion) {
 const kind=equipmentForMotion(motion);
 if(!kind)return null;
 const id=motion[kind.field],weapon=weapons.find(row=>row.id===id);
 if(!weapon||!compatible(weapon,frame))throw Error('This '+kind.label+' is unavailable for '+(frame?.label||frame?.id||'this body frame')+': '+id);
 return weapon;
}