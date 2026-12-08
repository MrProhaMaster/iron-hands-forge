'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DIRECTORY = 'assets/customization/decimation-v16';
const MANIFEST = DIRECTORY + '/manifest.json';
const cache = new Map();

function resourcePath(root, relative) {
  if (typeof relative !== 'string' || !relative.startsWith(DIRECTORY + '/') ||
      relative.split('/').some(part => !part || part === '.' || part === '..' || /[\\:\x00]/.test(part))) {
    throw Error('Invalid SM2 update resource path: ' + relative);
  }
  const file = fs.realpathSync.native(path.resolve(root, relative));
  if (!file.startsWith(fs.realpathSync.native(root) + path.sep)) throw Error('SM2 update resource outside data folder');
  return file;
}

function loadUpdateLibrary(root) {
  const file = path.resolve(root, MANIFEST);
  if (!fs.existsSync(file)) return {ready:false, revision:'absent', models:[], options:[], files:[]};
  const stat = fs.statSync(file);
  const stamp = [stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
  const stored = cache.get(file);
  if (stored?.stamp === stamp) return stored.library;
  const bytes = fs.readFileSync(resourcePath(root, MANIFEST));
  const manifest = JSON.parse(bytes.toString('utf8'));
  const {models, options, files} = manifest;
  if (!Array.isArray(models) || !Array.isArray(options) || !Array.isArray(files)) throw Error('Invalid SM2 update manifest');
  const listed = new Set();
  for (const entry of files) {
    if (!entry.path || listed.has(entry.path) || !/^[a-f0-9]{64}$/.test(entry.sha256) ||
        fs.statSync(resourcePath(root, entry.path)).size !== entry.bytes) throw Error('Invalid SM2 update file: ' + entry.path);
    listed.add(entry.path);
  }
  const byModel = new Map();
  for (const model of models) {
    if (!model.id || byModel.has(model.id) || !model.sourceClassId ||
        !listed.has(model.glb) || !listed.has(model.metadata)) throw Error('Invalid SM2 update model: ' + model.id);
    byModel.set(model.id,model);
  }
  const byOption = new Map();
  for (const option of options) {
    if (!option.slotId || !option.id || option.id.length > 160 || !option.classIds?.length ||
        !option.meshes?.length || !option.resolvedObjectIds?.length || !byModel.has(option.sourceAsset) ||
        !option.resolvedObjectIds.every(Number.isSafeInteger)) throw Error('Unresolved SM2 update part: ' + option.id);
    for (const classId of option.classIds) {
      const key = [classId,option.slotId,option.id].join('|');
      if (byOption.has(key)) throw Error('Duplicate SM2 update option: ' + key);
      byOption.set(key,option);
    }
  }
  const library = {...manifest, ready:true, byModel, byOption, revision:crypto.createHash('sha256').update(bytes).digest('hex')};
  cache.set(file, {stamp,library});
  return library;
}

// Install retail options on their owning frames before the Astartes profiles
// inherit their base and Forge creates its same-faction donor options.
function augmentUpdateRegistry(registry, library) {
  if (!library.ready) return registry;
  for (const frame of registry.classes.filter(frame => frame.available)) {
    for (const known of library.existing || []) {
      if (known.classId !== frame.id) continue;
      const slot=frame.slots.find(slot => slot.id===known.slotId);
      const part=slot?.options.find(part => part.id===known.id);
      if (part) part.label=known.label;
    }
    for (const record of library.options) {
      if (!record.classIds.includes(frame.id)) continue;
      let slot = frame.slots.find(slot => slot.id === record.slotId);
      if (!slot) {
        const empty = {id:'forge:none:' + record.slotId, label:'None', meshes:[], resolvedMeshes:[], resolvedObjectIds:[], forgeEmpty:true, geometryAvailable:true, geometryComplete:true};
        slot = {id:record.slotId, label:record.slotLabel || record.slotId, options:[empty], forgeAddedSlot:true};
        frame.slots.push(slot);
        frame.initialSelection[slot.id] = empty.id;
      }
      const nativeId = record.sourceOptionId || record.id;
      const existing = slot.options.findIndex(o => o.id === record.id || o.id === nativeId);
      const previous = existing === -1 ? null : slot.options[existing];
      const wasDonor = previous?.meshes?.length && previous.resolvedObjectIds?.length &&
        previous.geometryAvailable !== false && previous.geometryComplete !== false;
      const priorAvailability = !previous ? 'absent' : wasDonor ? 'available' : 'unavailable';
      if (wasDonor) (slot.forgePriorDonors ??= {})[previous.id]=previous;
      const part = {...record, id:previous?.id || record.id, sourceOptionId:nativeId,
        sourceClassId:frame.id, sourceTeam:frame.sourceTeam, resolvedMeshes:record.meshes,
        geometryAvailable:true, geometryComplete:true, resolutionStatus:'complete',
        isInitial:frame.initialSelection[slot.id] === (previous?.id || record.id), isDefault:previous?.isDefault || false,
        tags:[...new Set([...(previous?.tags || []),...(record.tags || [])])],
        forgeSm2Update:{modelId:record.sourceAsset, classId:frame.id, optionId:record.id, slotId:record.slotId,priorAvailability}};
      if (existing < 0) slot.options.push(part);
      else slot.options[existing] = part;
    }
    for (const record of library.empty || []) {
      if (record.classId!==frame.id) continue;
      const slot=frame.slots.find(slot=>slot.id===record.slotId);
      if (!slot || slot.options.some(part=>part.id===record.id)) continue;
      slot.options.push({...record,meshes:[],resolvedMeshes:[],resolvedObjectIds:[],forgeEmpty:true,
        geometryAvailable:true,geometryComplete:true,resolutionStatus:'empty',sourceClassId:frame.id,sourceTeam:frame.sourceTeam});
    }
    for (const slot of frame.slots) {
      // Several localized retail titles describe a family. The source IDs distinguish
      // individual castings and finishes, which the name-based grid would merge.
      const byTitle=new Map();
      for (const part of slot.options.filter(o=>o.forgeSm2Update)) {
        if (!byTitle.has(part.label)) byTitle.set(part.label,[]);
        byTitle.get(part.label).push(part);
      }
      for (const group of byTitle.values()) {
        if (group.length<2) continue;
        const tokens=group.map(part=>part.sourceOptionId.split('_'));
        const common=tokens[0].filter(token=>tokens.every(row=>row.includes(token)));
        group.forEach((part,i)=>{
          const detail=tokens[i].filter(token=>!common.includes(token)).join(' ')
            .replace(/a(?:trificer|rtificier)/g,'artificer').replace(/no paint/g,'unpainted');
          if (detail) part.label+=' · '+detail.replace(/\b\w/g,c=>c.toUpperCase());
        });
      }
    }
  }
  return registry;
}

module.exports = {DIRECTORY, MANIFEST, resourcePath, loadUpdateLibrary, augmentUpdateRegistry};
