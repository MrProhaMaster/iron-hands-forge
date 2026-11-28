/** Faction of the selectable outfit part, independent of the body displaying it.
 * Retail appearance ownership distinguishes the two Engineer sets with identical
 * region IDs. Astartes intentionally copies most regions to both appearance tables.
 * For those rows, use the authored identity of the part, not the menu it came from.
 */
const chaosIdentity = /(?:^|[^a-z0-9])(?:ch|chaos|heretic|traitor|imurah|rubric|khorne|nurgle|tzeentch|slaanesh|black[ _-]legion|world[ _-]eaters?|death[ _-]guard|thousand[ _-]sons?|night[ _-]lords?|alpha[ _-]legion|iron[ _-]warriors?|word[ _-]bearers?|emperors?[ _-]children|red[ _-]corsairs?)(?:$|[^a-z0-9])/iu;

// The main visible plate is a Chaos constructor part in these generically named
// Astartes recipes. Loyalist chapter kitbashes with borrowed tubes, necks, studs
// or plates plus chapter insignia are classified by their own authored identity.
const chaosArmourDonors = new Map([
 ['helmet_mark3', 'ch_support_helmet_01_grp'],
 ['chest_mark3', 'ch_mark3_cuirasse_01'],
 ['chest_mark4', 'ch_raider_cuirasse_01'],
 ['left_pauldron_mark3', 'ch_mark3_shoulder_l_01'],
 ['left_greave_mark5', 'ch_sniper_shin_l_01_grp'],
 ['right_greave_mark5', 'ch_sniper_shin_r_01_grp'],
]);

export function normalizeFaction(value) {
 return typeof value === 'string' && value.toLowerCase() === 'chaos' ? 'chaos' : 'loyalist';
}

export function classifyArmourPart(option, slot) {
 const slotId = typeof slot === 'string' ? slot : slot?.id;
 const id = option?.id || '';
 const exactId = id.replace(/^forge:[^:]+:/u, '');
 const isMod = Boolean(option?.forgeAstartes) || exactId.startsWith('astartes:');
 if (option?.forgeEmpty || option?.resolutionStatus === 'empty' || id.startsWith('forge:none:')) return 'shared';
 if (isMod && (slotId || option?.slotId) === 'MODDED_SLOT_1') return 'shared';

 // The native owner is authoritative even when both teams use the same region ID.
 if (!isMod) {
  const team = option?.sourceTeam || /(?:^|\.)appearancesByTeams\.(CHAOS|LOYALIST)\./u.exec(option?.sourcePath || '')?.[1];
  if (team === 'CHAOS' || team === 'LOYALIST') return normalizeFaction(team);
 }
 const sourceId = (option?.sourceOptionId || option?.forgeCrossClass?.optionId || exactId)
  .replace(/^astartes:/u, '').replace(/:[a-f0-9]{8}$/iu, '').toLowerCase();
 if (chaosIdentity.test(sourceId) || chaosIdentity.test(option?.label || '')) return 'chaos';
 if (isMod) {
  const donor = chaosArmourDonors.get(sourceId);
  if (donor && (option.sourceMeshes || option.meshes || []).some(mesh => mesh.toLowerCase() === donor)) return 'chaos';
  const teams = option.sourceTeams || option.sourceDefinitions?.map(row => row.team);
  if (teams?.length && teams.every(team => team === 'CHAOS')) return 'chaos';
 }
 return 'loyalist';
}

export function isArmourPartForFaction(option, slot, faction) {
 const owner = classifyArmourPart(option, slot);
 return owner === 'shared' || owner === normalizeFaction(faction);
}
