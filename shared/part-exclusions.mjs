/** User-curated part names. Source files remain intact; excluded choices are not selectable. */
import {optionLabel} from './ui-labels.mjs';
// Treat hair as a word so Chairon's equipment stays available. A bare head
// explicitly named "no beard" is a head variant, not a removable beard.
function groomingPart(name, option) {
 const words = name.replace(/[_-]/g, ' ').replace(/\bno\s+beards?\b/giu, '');
 const standaloneMoustache = option?.resolvedMeshes?.length > 0
  && option.resolvedMeshes.every(mesh => /(?:^|_)moustache$/iu.test(mesh));
 if (standaloneMoustache) return /\bmo?ustach(?:e|es)?\b/iu.exec(words);
 return /\b(?:hairs?|beards?)\b/iu.exec(words);
}

const EXCLUDED_NAME=/guardsman|astropath|com+issar/iu;
// The source labels this hidden-rarity item without a trailing "hidden" word.
const EXCLUDED_EXACT_NAMES=new Set(['chest custom carcharodons','chest custom carcharodons hidden','chest custom charcaradons hidden']);
// This selectable Astartes chest row exposes 2,286 objects from both armies.
// Unavailable source rows remain visible with their source diagnostic.
const EXCLUDED_REGION_IDS = new Set(['helmet_custom_champion_support_hidden', 'chest_all_hidden']);
export function partNameExclusion(option){
 const name=optionLabel(option).normalize('NFKC');
 const sourceId = (typeof option === 'object' && (option?.sourceOptionId || option?.forgeCrossClass?.optionId || option?.id) || '')
  .replace(/^forge:[^:]+:/u, '').replace(/^astartes:/u, '').replace(/:[a-f0-9]{8}$/iu, '').toLowerCase();
 const labelId = name.trim().toLowerCase().replace(/[\s-]+/gu, '_');
 const excludedId = EXCLUDED_REGION_IDS.has(sourceId) ? sourceId : labelId;
 if (EXCLUDED_REGION_IDS.has(excludedId)) return {name, matchedText:excludedId.replaceAll('_', ' '), retiredOutfit:true};
 const match=EXCLUDED_NAME.exec(name);
 if(match)return{name,matchedText:match[0].toLowerCase()};
 const grooming = groomingPart(name, option);
 if (grooming) return {name, matchedText:grooming[0].toLowerCase(), retiredGrooming:true};
 const normalized=name.trim().replace(/\s+/gu,' ').toLowerCase();
 return EXCLUDED_EXACT_NAMES.has(normalized)?{name,matchedText:normalized}:null;
}

/** Applied after all native, mod and cross-class choices have been assembled. */
export function excludeNamedParts(registry){
 for(const frame of registry.classes||[]){
  for(const slot of frame.slots||[]){
   const oldDefault=frame.initialSelection?.[slot.id];
   const retired = [];
   const retiredOutfit = new Set(slot.retiredFactionIds || []);
   let removedDefault = false;
   slot.options = slot.options.filter(option => {
    const exclusion = partNameExclusion(option);
    if (!exclusion) return true;
    if (option.id === oldDefault) removedDefault = true;
    if (exclusion.retiredGrooming) retired.push(option.id);
    if (exclusion.retiredOutfit) retiredOutfit.add(option.id);
    return false;
   });
   // Keep exact retired IDs so importing an old code can clear just its cosmetic.
   if (retired.length) slot.retiredGroomingIds = retired;
   if (retiredOutfit.size) slot.retiredFactionIds = [...retiredOutfit];
   if(removedDefault||!slot.options.length){
    const id='forge:none:'+slot.id;
    if(!slot.options.some(option=>option.id===id))slot.options.unshift({id,label:'РќРµС‚',meshes:[],resolvedMeshes:[],resolvedObjectIds:[],geometryAvailable:true,geometryComplete:true,resolutionStatus:'empty',forgeEmpty:true,isInitial:true,isDefault:true});
    (frame.initialSelection??={})[slot.id]=id;
    for(const option of slot.options)option.isInitial=option.id===id;
   }
  }
 }
 return registry;
}

export function clearRetiredGrooming(selection, frame) {
 for (const slot of frame.slots) {
  if (!slot.retiredGroomingIds?.includes(selection[slot.id])) continue;
  const empty = slot.options.find(option => option.forgeEmpty || option.resolutionStatus === 'empty');
  selection[slot.id] = empty?.id ?? frame.initialSelection[slot.id];
 }
}

/** Exact old source IDs still explain why an archived selection is rejected by export. */
export function excludedPartSelection(sourceRegistry,classId,slotId,optionId){
 if(typeof optionId!=='string')return null;
 const foreign=/^forge:([^:]+):(.+)$/u.exec(optionId);
 const sourceClassId=foreign?.[1]||classId,sourceId=foreign?.[2]||optionId;
 const frame=sourceRegistry.classes?.find(frame=>frame.id===sourceClassId);
 const option=frame?.slots?.find(slot=>slot.id===slotId)?.options.find(option=>option.id===sourceId);
 return option?partNameExclusion(option):null;
}