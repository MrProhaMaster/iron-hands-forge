import {equipWeaponModel} from './weapon-graft.mjs';
import {meleeEquipment} from './weapon-library.mjs';

export const meleeSlot=meleeEquipment.slot;
export const equipMeleeModel=(base,binLength,source,weapon)=>equipWeaponModel(base,binLength,source,weapon,meleeEquipment);
