import {loadWeaponLibrary,weaponCatalog,resolveEquippedWeapon,meleeEquipment} from './weapon-library.mjs';

export const loadMeleeLibrary=(dataRoot,config)=>loadWeaponLibrary(dataRoot,config,meleeEquipment);
export const meleeCatalog=(library,registry,config)=>weaponCatalog(library,registry,config,meleeEquipment);
export const resolveMeleeWeapon=(weapons,frame,motion)=>motion?.stance==='melee'?resolveEquippedWeapon(weapons,frame,motion):null;
