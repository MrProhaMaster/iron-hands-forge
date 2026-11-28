import {graftCrossClassModel} from './cross-class-graft.mjs';
import {graftAttachedModel} from './attachment-graft.mjs';

import {meleeEquipment} from './weapon-library.mjs';

export function equipWeaponModel(base,binLength,source,weapon,kind) {
 const selected=source.json.nodes.flatMap((n,i)=>n.mesh===undefined?[]:[i]);
 if(!selected.length)throw Error('Empty '+kind.label+' model: '+weapon.id);
 // The power fist is an entire skinned arm, including the native upper-arm undersuit.
 const glove=kind===meleeEquipment&&weapon.family==='power_fist',options={
  selectedNodes:selected,slotId:kind.slot,objectIdBase:1650000000
 };
 // Several constructors include the real glove rig even when none of their
 // prepared armour uses it. Make those exact bones available to the skinned graft.
 const gloveJoints=glove?base.nodes.flatMap((node,i)=>node.mesh===undefined&&/^(?:ARM2R|HANDR|R[1-5]_fing[1-3])_glove$/.test(node.name)?[i]:[]):[];
 const graft=glove ? graftCrossClassModel(base,binLength,source.json,source.bin,{
  ...options,sourceClassId:weapon.id,additionalTargetJoints:gloveJoints
 }) : graftAttachedModel(base,binLength,source.json,source.bin,{
  ...options,sourceModelId:weapon.id,followNodeName:weapon.socket,
  position:weapon.mount?.position,rotation:weapon.mount?.rotation
 });
 if(glove){
  // If a constructor entirely lacks this native branch, the graft restores it.
  // Keep the genuine names for the clip and Blender's animation targets.
  const names=new Set(base.nodes.map(n=>n.name));
  for(const id of graft.helperNodes){
   const node=graft.json.nodes[id],name=node.extras.sourceBoneName;
   if(!names.has(name)&&/^(?:ARM2R|HANDR|R[1-5]_fing[1-3])_glove$/.test(name)){
    node.name=name;names.add(name);
   }
  }
 }
 graft.meshRecords.forEach((record,i)=>{
  record.forgeWeaponSourceMesh=source.json.nodes[selected[i]].mesh;
 });
 const firstMesh=base.meshes.length;
 for(const node of graft.json.nodes)if(node.mesh>=firstMesh)node.extras={...node.extras,[kind.marker]:weapon.id};
 for(const mesh of graft.json.meshes.slice(firstMesh))mesh.extras={...mesh.extras,[kind.marker]:weapon.id};
 graft.diagnostics={...graft.diagnostics,[kind.field]:weapon.id,faction:weapon.faction,
  ...(glove?{replacedSlot:'RIGHT_GAUNTLET'}:{socket:weapon.socket})};
 return graft;
}