import {restoreShieldSelection} from './shield-options.mjs';
/** Archived Loyalist codes used a combined inventory. Only replace known retired choices. */
export function restoreFactionOutfit(soldier, frame) {
 let changed = restoreShieldSelection(soldier,frame);
 for (const slot of frame.slots) {
  const id=soldier.selection[slot.id];
  if (!slot.retiredFactionIds?.includes(id) || slot.options.some(o=>o.id===id)) continue;
  soldier.selection[slot.id] = frame.initialSelection[slot.id];
  if (soldier.appearance?.parts) delete soldier.appearance.parts[slot.id];
  if (soldier.appearance?.decals) delete soldier.appearance.decals[slot.id];
  changed = true;
 }
 if (frame.faction==='chaos' && Object.keys(soldier.appearance?.decals||{}).length) {
  soldier.appearance.decals = {};
  changed = true;
 }
 return changed;
}

/** Server and standalone export share the same allowlist as the builder. */
export function validateFactionOutfit(soldier, frame) {
 restoreShieldSelection(soldier,frame);
 if (frame.faction==='chaos' && Object.keys(soldier.appearance?.decals||{}).length) throw Error('Iron Hands heraldry is available only on Loyalist armour.');
 for (const [slotId, optionId] of Object.entries(soldier.selection)) {
  const slot = frame.slots.find(s=>s.id===slotId);
  if (!slot || !slot.options.some(o=>o.id===optionId) && !slot.retiredGroomingIds?.includes(optionId)) throw Error('This part is unavailable for '+(frame.label||frame.id)+' / '+slotId+': '+optionId);
 }
}
