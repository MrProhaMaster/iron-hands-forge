import {configureChaosBulwarkShield} from './shield-options.mjs';
import {excludeNamedParts} from './part-exclusions.mjs';
import {isArmourPartForFaction} from './armour-factions.mjs';
const side = frame => frame.sourceTeam==='CHAOS' ? 'chaos' : 'loyalist';
/** A class-independent view of the packaged, verified geometry catalogue.
 * Original option IDs stay valid. Foreign IDs explicitly retain their source class.
 * This is an authored assembly policy, not a copy of any game/mod executable.
 */
export function augmentCustomizationRegistry(registry){
 const result=structuredClone(registry);
 for(const frame of result.classes||[]){
  frame.faction=side(frame);
  for(const slot of frame.slots||[]){
   const retired=[];
   slot.options=slot.options.filter(option=>{
    if(isArmourPartForFaction(option,slot,frame.faction))return true;
    if(frame.faction==='loyalist')retired.push(option.id);
    return false;
   });
   if(retired.length)slot.retiredFactionIds=retired;
   if(frame.initialSelection?.[slot.id]&&!slot.options.some(o=>o.id===frame.initialSelection[slot.id])){
    const fallback=slot.options.find(o=>o.isDefault&&!o.forgeUnavailable&&o.geometryAvailable!==false);
    if(fallback)frame.initialSelection[slot.id]=fallback.id;
    else delete frame.initialSelection[slot.id];
   }
  }
 }
 // Keep a snapshot of each donor's original slots. Newly added cross-class
 // choices must never become inputs for another graft.
 const classes=result.classes.filter(c=>c.available&&c.tpl).map(c=>({...c,slots:c.slots.map(s=>({...s,options:[...s.options]}))}));
 const slots=new Map();
 for(const c of classes)for(const s of c.slots||[]){
  if(!slots.has(s.id))slots.set(s.id,{...structuredClone(s),options:[]});
 }
 for(const target of result.classes||[]){
  if(!target.available)continue;
  target.initialSelection??={};
  for(const [slotId,definition]of slots){
   let slot=target.slots.find(s=>s.id===slotId);
   if(!slot){
    const empty={id:'forge:none:'+slotId,label:'Нет',meshes:[],resolvedMeshes:[],resolvedObjectIds:[],geometryAvailable:true,geometryComplete:true,resolutionStatus:'empty',forgeEmpty:true};
    slot={...structuredClone(definition),options:[empty],forgeAddedSlot:true};
    delete slot.retiredFactionIds;
    delete slot.retiredGroomingIds;
    target.slots.push(slot);target.initialSelection[slotId]=empty.id;
   }
   // An originally empty/unsupported slot must start empty after foreign options are added.
   if(!target.initialSelection[slotId]){
    const id='forge:none:'+slotId;
    if(!slot.options.some(o=>o.id===id))slot.options.unshift({id,label:'Нет',meshes:[],resolvedMeshes:[],resolvedObjectIds:[],geometryAvailable:true,geometryComplete:true,resolutionStatus:'empty',forgeEmpty:true});
    target.initialSelection[slotId]=id;
   }
   const ids=new Set(slot.options.map(o=>o.id));
   // Old recipes could select a specific donor before this frame received the
   // same retail region itself. Keep the exact donor under its saved ID.
   const newlyNative=new Set(slot.options.filter(o=>o.forgeSm2Update?.priorAvailability==='absent').map(o=>o.id));
   for(const source of classes){
    if(source.id===target.id||source.faction!==target.faction)continue;
    const donor=source.slots.find(s=>s.id===slotId);if(!donor)continue;
    for(const option of donor.options){
     if(option.forgeCrossClass||option.forgeBionic||option.forgeAstartes||option.forgeEmpty)continue;
     const legacyAlias=newlyNative.has(option.id)&&(!option.forgeSm2Update||option.forgeSm2Update.priorAvailability==='available');
     if(ids.has(option.id)&&!legacyAlias)continue;
     if(!Array.isArray(option.meshes)||!option.meshes.length||!Array.isArray(option.resolvedObjectIds)||!option.resolvedObjectIds.length||option.geometryAvailable===false||option.geometryComplete===false)continue;
     const id='forge:'+source.id+':'+option.id;if(ids.has(id))continue;
     const casting=(legacyAlias && donor.forgePriorDonors?.[option.id])||option;
     slot.options.push({...structuredClone(casting),id,isInitial:false,isDefault:false,shared:true,...(legacyAlias?{forgeLegacyAlias:true}:{}),sourceClassId:source.id,sourceAsset:source.tpl,sourceOptionId:option.id,sourceLabel:source.label||source.id,forgeCrossClass:{classId:source.id,asset:source.tpl,slotId,optionId:option.id}});
     ids.add(id);
    }
   }
  }
 }
 result.customization={version:1,policy:'cross-class-packaged-geometry',offline:true};
 for(const target of result.classes)for(const slot of target.slots||[])delete slot.forgePriorDonors;
 excludeNamedParts(result);
 for(const frame of result.classes||[])configureChaosBulwarkShield(frame);
 return result;
}
