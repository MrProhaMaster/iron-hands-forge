'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DIRECTORY = 'assets/customization/chaos-v1';
const CATALOG = DIRECTORY + '/catalog.json';
const NATIVE = 'assets/characters/SM2-retail-constructors/source-v5';
const VALIDATIONS = ['transformValidation','restSkinValidation','weightPackingValidation','skinProfileWeldValidation'];
const cache = new Map();
const absent = {ready:false,classes:[],assets:[],revision:'absent'};
const stamp = stat => [stat.size,stat.mtimeMs,stat.ctimeMs].join(':');

function checkedFile(dataRoot, relative) {
 const file = path.join(dataRoot,relative), real = fs.realpathSync(file);
 if (!real.startsWith(fs.realpathSync(dataRoot)+path.sep)) throw Error('Chaos resource is outside the data folder');
 const stat = fs.statSync(real);
 if (!stat.isFile() || !stat.size) throw Error('Empty Chaos resource: '+relative);
 return {file:real,stat};
}
function fileHash(file) {
 const hash=crypto.createHash('sha256'), block=Buffer.allocUnsafe(1024*1024), fd=fs.openSync(file,'r');
 try {
  let count;
  while((count=fs.readSync(fd,block,0,block.length,null))>0) hash.update(block.subarray(0,count));
 } finally { fs.closeSync(fd); }
 return hash.digest('hex');
}
function loadChaosLibrary(dataRoot) {
 dataRoot = path.resolve(dataRoot);
 const directory = path.join(dataRoot,DIRECTORY);
 if (!fs.existsSync(directory)) return absent;
 const catalog = checkedFile(dataRoot,CATALOG);
 const previous = cache.get(directory), catalogStamp = stamp(catalog.stat);
 const value = previous?.catalogStamp === catalogStamp ? previous.value : JSON.parse(fs.readFileSync(catalog.file, 'utf8').replace(/^\uFEFF/, ''));
 if (value.schema!=='iron-hands-forge-chaos-v1' || !Array.isArray(value.classes) || !value.classes.length || !Array.isArray(value.assets)) throw Error('Invalid Chaos resource catalogue');
 const sets = new Set(value.assets.map(record=>record.asset));
 if (sets.size!==value.assets.length || value.classes.some(frame=>!/^CHAOS_PVE_PVP_[A-Z0-9_]+$/.test(frame.id) || frame.sourceTeam!=='CHAOS' || !frame.available || !sets.has(frame.tpl) || !Array.isArray(frame.slots) || !frame.slots.length || !frame.initialSelection)) throw Error('Invalid Chaos body frame');
 if (new Set(value.classes.map(frame=>frame.id)).size!==value.classes.length) throw Error('Duplicate Chaos body frame');
 const files = [], versions = [catalogStamp];
 for (const record of value.assets) {
  if (!/^cc_ch_constructor_[a-z0-9_]+$/.test(record.asset) || !VALIDATIONS.every(key=>record[key]==='passed')) throw Error('Unverified Chaos constructor: '+record.asset);
  const glb = checkedFile(dataRoot,DIRECTORY+'/'+record.asset+'.glb'), metadata = checkedFile(dataRoot,DIRECTORY+'/'+record.asset+'.json');
  files.push({glb,metadata,record});
  versions.push(stamp(glb.stat),stamp(metadata.stat));
 }
 const revision = versions.join('|');
 if (previous?.revision===revision) return previous.result;
 for (const {glb,metadata,record} of files) {
  if (fileHash(glb.file)!==record.glbSha256 || fileHash(metadata.file)!==record.metadataSha256) throw Error('Checksum mismatch for Chaos constructor: '+record.asset);
  const header = Buffer.alloc(12), fd = fs.openSync(glb.file,'r');
  try { fs.readSync(fd,header,0,12,0); } finally { fs.closeSync(fd); }
  const meta=JSON.parse(fs.readFileSync(metadata.file,'utf8').replace(/^\uFEFF/, ''));
  if (header.readUInt32LE(0)!==0x46546c67 || header.readUInt32LE(4)!==2 || header.readUInt32LE(8)!==glb.stat.size || !Array.isArray(meta.meshes) || !meta.meshes.length) throw Error('Invalid Chaos constructor model or metadata: '+glb.file);
 }
 const result = {ready:true,classes:value.classes,assets:value.assets,revision};
 cache.set(directory,{catalogStamp,value,revision,result});
 return result;
}
function withChaosFrames(registry, library) {
 if (!library?.ready) return registry;
 const ids = new Set(registry.classes.map(c=>c.id));
 if (library.classes.some(c=>ids.has(c.id))) throw Error('Duplicate Chaos class ID in native and supplemental catalogues');
 return {...registry,classes:[...registry.classes,...library.classes]};
}
function nativeSourcePath(dataRoot, tpl, library, extension) {
 if (!/^[a-zA-Z0-9_]+$/.test(tpl) || !['.glb','.json'].includes(extension)) throw Error('Invalid native model path');
 const directory = library?.assets?.some(record=>record.asset===tpl) ? DIRECTORY : NATIVE;
 return path.join(dataRoot,directory,tpl+extension);
}
module.exports = {DIRECTORY,CATALOG,loadChaosLibrary,withChaosFrames,nativeSourcePath};
