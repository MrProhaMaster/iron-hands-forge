const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const DIRECTORY='assets/customization/custom-stl-v1';
const MANIFEST=DIRECTORY+'/manifest.json';
const SCHEMA='iron-hands-forge-custom-stl-library-v1';
const TACTICAL_CLASS='PVE_PVP_SOLDIER', TERMINATOR_CLASS='PVE_PVP_CHARACTER_MOD_1';
const CLASS_BY_FRAME={Tactical:TACTICAL_CLASS,AstartesTerminator:TERMINATOR_CLASS};
const IDS=[...[[5,'IH'],[39,'M'],[16,'T']].flatMap(([count,prefix])=>Array.from({length:count},(_,i)=>prefix+String(i+1).padStart(2,'0')))];
const SHA=/^[a-f0-9]{64}$/;
const absent={ready:false,models:[],files:[],revision:'absent'};
const fileCache=new Map();
function modelPath(id,connector=false){return DIRECTORY+'/models/'+id+(connector?'.connector':'')+'.glb'}
function hashFile(file){
 const hash=crypto.createHash('sha256'), buffer=Buffer.allocUnsafe(1024*1024), fd=fs.openSync(file,'r');
 try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,n));}finally{fs.closeSync(fd)}
 return hash.digest('hex');
}
function inspectFile(root,relative){
 const file=path.join(root,relative), info=fs.statSync(file);
 for(let current=file;current!==root;current=path.dirname(current))if(fs.lstatSync(current).isSymbolicLink())throw Error('Unexpected link: '+relative);
 if(!info.isFile()||!info.size)throw Error('Missing file: '+relative);
 const real=path.relative(fs.realpathSync(root),fs.realpathSync(file));
 if(path.isAbsolute(real)||real==='..'||real.startsWith('..'+path.sep))throw Error('File escapes library: '+relative);
 return {file,bytes:info.size,stamp:[info.size,info.mtimeMs,info.ctimeMs,info.ino].join(':')};
}
function verifiedHash(entry){
 const cached=fileCache.get(entry.file);
 if(cached?.stamp===entry.stamp)return cached.hash;
 const hash=hashFile(entry.file);
 fileCache.set(entry.file,{stamp:entry.stamp,hash});
 return hash;
}
function loadCustomStlLibrary(dataRoot){
 const root=path.resolve(dataRoot), folder=path.join(root,DIRECTORY);
 if(!fs.existsSync(folder))return absent;
 const mf=inspectFile(root,MANIFEST), manifest=JSON.parse(fs.readFileSync(mf.file,'utf8').replace(/^\uFEFF/,''));
 const {schema,version,sourceReviewSHA256,models,files}=manifest;
 if(schema!==SCHEMA||version!==1||!SHA.test(sourceReviewSHA256)||!Array.isArray(models)||!Array.isArray(files)||models.length!==IDS.length)throw Error('Invalid Custom STL manifest');
 const byPath=new Map(), seen=new Set(), expected=new Map();
 for(const row of files){
  if(!row||typeof row.path!=='string'||byPath.has(row.path)||!Number.isSafeInteger(row.bytes)||row.bytes<=0||!SHA.test(row.sha256))throw Error('Invalid Custom STL file record');
  byPath.set(row.path,row);
 }
 let connectors=0;
 for(const m of models){
  const {id,name,frame,glb,glbSHA256,neckConnector,headBindWorldGLTF,allowedClassIds,sourceActorScale,motionLimitsYawDegrees}=m;
  const term=id.startsWith('T'), wantFrame=term?'AstartesTerminator':'Tactical';
  if(!IDS.includes(id)||seen.has(id)||typeof name!=='string'||!name.trim()||frame!==wantFrame||allowedClassIds?.length!==1||allowedClassIds[0]!==CLASS_BY_FRAME[frame]||
   sourceActorScale!==(term?1.15:1)||glb!==modelPath(id)||!SHA.test(glbSHA256)||
   !Array.isArray(headBindWorldGLTF)||headBindWorldGLTF.length!==4||!headBindWorldGLTF.every(r=>Array.isArray(r)&&r.length===4&&r.every(Number.isFinite))||
   (motionLimitsYawDegrees!==undefined&&(!Array.isArray(motionLimitsYawDegrees)||motionLimitsYawDegrees.length!==2||!motionLimitsYawDegrees.every(Number.isFinite)||motionLimitsYawDegrees[0]>0||motionLimitsYawDegrees[1]<0)))throw Error('Invalid Custom STL model: '+id);
  seen.add(id); expected.set(glb,glbSHA256);
  if(neckConnector){
   if(!term||neckConnector.glb!==modelPath(id,true)||!SHA.test(neckConnector.glbSHA256)||neckConnector.actorScaleApplied!==false)throw Error('Invalid Custom STL neck connector: '+id);
   connectors++; expected.set(neckConnector.glb,neckConnector.glbSHA256);
  }
 }
 if(connectors!==11||expected.size!==files.length)throw Error('Incomplete Custom STL inventory');
 for(const [relative,hash] of expected){
  const record=byPath.get(relative), info=inspectFile(root,relative);
  if(record?.sha256!==hash||record?.bytes!==info.bytes||verifiedHash(info)!==hash)throw Error('Custom STL checksum mismatch: '+relative);
 }
 return {ready:true,models,files,revision:verifiedHash(mf)};
}
function customStlSummary(library){
 return {ready:library.ready,helmets:library.models.length,connectors:library.models.filter(m=>m.neckConnector).length,tactical:library.models.filter(m=>m.frame==='Tactical').length,terminator:library.models.filter(m=>m.frame==='AstartesTerminator').length};
}
function optionId(model){return 'custom-stl:'+model.id}
function augmentCustomStlRegistry(registry,library){
 if(!library?.ready)return registry;
 const classes=registry.classes.map(c=>{
  const matching=library.models.filter(m=>m.allowedClassIds.includes(c.id));
  if(!matching.length)return c;
  if(!c.slots.some(s=>s.id==='HELMET'))throw Error('Custom STL helmet slot missing: '+c.id);
  const slots=c.slots.map(s=>{
   if(s.id!=='HELMET')return s;
   const options=[...s.options];
   for(const m of matching){
    const id=optionId(m), label=m.name+' ['+m.id+']';
    if(options.some(o=>o.id===id))throw Error('Duplicate Custom STL option: '+id);
    options.push({id,label,name:label,slotId:s.id,meshes:[],resolvedMeshes:[],resolvedObjectIds:[],geometryAvailable:true,geometryComplete:true,resolutionStatus:'complete',sourceLabel:'Custom STL',tags:['custom-stl'],isInitial:false,isDefault:false,targetClassIds:m.allowedClassIds,forgeCustomSTL:m});
   }
   return {...s,options};
  });
  return {...c,slots};
 });
 for(const model of library.models)if(!classes.some(c=>model.allowedClassIds.includes(c.id)))throw Error('Custom STL body frame missing: '+model.id);
 return {...registry,classes};
}
function restrictedCustomStlSelection(library,classId,slotId,id){
 if(slotId!=='HELMET'||typeof id!=='string'||!id.startsWith('custom-stl:'))return null;
 const model=library?.models?.find(m=>optionId(m)===id);
 return model&&!model.allowedClassIds.includes(classId)?{id,name:model.name,allowedClassIds:model.allowedClassIds}:null;
}
module.exports={DIRECTORY,MANIFEST,SCHEMA,CLASS_BY_FRAME,IDS,modelPath,hashFile,loadCustomStlLibrary,customStlSummary,augmentCustomStlRegistry,restrictedCustomStlSelection};
