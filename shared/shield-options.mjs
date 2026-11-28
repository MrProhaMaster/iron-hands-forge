import {hasPartGeometry} from './part-geometry.mjs';

const CHAOS_BULWARK = 'CHAOS_PVE_PVP_TANK';
const NO_SHIELD = 'vanity_tank_no_shield';

export function isNoShieldOption(option) {
 if (!option) return false;
 const region = option.sourceOptionId || option.id;
 return (region === NO_SHIELD || /^astartes:vanity_tank_no_shield(?::[a-f0-9]{8})?$/u.test(region)) && !hasPartGeometry(option);
}

export function isShieldOption(option) {
 if (!option || option.forgeUnavailable || option.geometryAvailable === false) return false;
 const source = option.sourceAsset || option.forgeAstartes?.modelId;
 if ((source === 'astartes_combat_shield' || source === 'combat_shield') && option.resolvedObjectIds?.length) return true;
 return option.components?.some(isShieldOption) || false;
}

export function configureChaosBulwarkShield(frame) {
 if (frame.id !== CHAOS_BULWARK || !frame.available) return;
 const slot = frame.slots.find(s => s.id === 'VANITY');
 if (!slot) return;
 const existing = slot.options.filter(isNoShieldOption);
 const none = existing.find(o => o.sourceClassId === 'PVE_PVP_TANK') || existing[0] || {
  id:NO_SHIELD, label:'Vanity tank no shield', sourceOptionId:NO_SHIELD, sourceTeam:'CHAOS',
  meshes:[], resolvedMeshes:[], resolvedObjectIds:[], geometryAvailable:true, geometryComplete:true,
  forgeEmpty:true, resolutionStatus:'empty'
 };
 // Pending actors have a source selector but no packaged geometry. They remain
 // distinct from an intentional empty choice in lightly provisioned libraries.
 const empty = o => !hasPartGeometry(o) && !o.equipmentActorMeshes?.length && !o.forgeUnavailable && o.geometryAvailable !== false;
 slot.retiredShieldEmptyIds = slot.options.filter(o => o !== none && empty(o)).map(o => o.id);
 slot.options = [none, ...slot.options.filter(o => o !== none && !empty(o))];
 frame.initialSelection.VANITY = none.id;
 for (const option of slot.options) option.isInitial = option.isDefault = option === none;
}

export function restoreShieldSelection(soldier, frame) {
 if (frame.id !== CHAOS_BULWARK) return false;
 const slot = frame.slots.find(s => s.id === 'VANITY');
 const id = soldier.selection.VANITY;
 if (!slot?.retiredShieldEmptyIds?.includes(id)) return false;
 soldier.selection.VANITY = frame.initialSelection.VANITY;
 return true;
}
