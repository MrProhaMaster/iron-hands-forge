import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {safeRelative,verifyBundle} from './bundle-resources.mjs';

const {SCHEMA,MANIFEST,CLASS_BY_FRAME,IDS,modelPath,hashFile,loadCustomStlLibrary,customStlSummary}=createRequire(import.meta.url)('../shared/custom-stl-library.cjs');
const [baseArg,reviewArg,outArg]=process.argv.slice(2);
if(!baseArg||!reviewArg||!outArg)throw Error('Usage: node scripts/prepare-custom-stl-resources.mjs BASE_DATA REVIEW_ROOT OUT_DATA');
const base=path.resolve(baseArg), review=path.resolve(reviewArg), out=path.resolve(outArg);
const reviewPath=path.join(review,'review/manifest.json');
const readJSON=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const manifest=readJSON(reviewPath), proof=readJSON(path.join(review,'postfit-final/FINAL_DELIVERY.json'));
if(!manifest.finalSizeAndSurfaceReady||!proof.all60CurrentFilesVerified||manifest.models.length!==IDS.length)throw Error('Reviewed Custom STL models are not complete');
const baseReport=verifyBundle(base), baseManifest=readJSON(path.join(base,'bundle-manifest.json'));
if(baseReport.appVersion!=='0.5.0')throw Error('Expected the verified Forge 0.5.0 base');
const files=[], copies=baseManifest.files.map(r=>({src:path.join(base,safeRelative(r.path)),relative:r.path}));
function add(relative,source,sha256){
 const src=fs.realpathSync(path.join(review,safeRelative(source))), fromReview=path.relative(fs.realpathSync(review),src);
 if(path.isAbsolute(fromReview)||fromReview==='..'||fromReview.startsWith('..'+path.sep))throw Error('Asset escapes the source library: '+source);
 const stat=fs.statSync(src);
 if(!stat.isFile()||hashFile(src)!==sha256)throw Error('Reviewed checksum differs: '+source);
 files.push({path:relative,bytes:stat.size,sha256});
 copies.push({src,relative});
}
const models=IDS.map(id=>{
 const m=manifest.models.find(row=>row.id===id);
 if(!m?.colourAndNeckFitReady||m.actorScaleApplied!==false)throw Error('Missing final fit: '+id);
 const {frame,glbSHA256,headBindWorldGLTF,sourceActorScale,motionLimitsYawDegrees}=m;
 const glb=modelPath(id);
 add(glb,m.glb,glbSHA256);
 let neckConnector;
 if(m.neckConnector){
  neckConnector={glb:modelPath(id,true),glbSHA256:m.neckConnector.glbSHA256,actorScaleApplied:m.neckConnector.actorScaleApplied};
  add(neckConnector.glb,m.neckConnector.glb,neckConnector.glbSHA256);
 }
 return {id,name:m.label.replace(/^Custom STL\s*\|\s*/,'').replace(/^./,c=>c.toUpperCase()),frame,glb,glbSHA256,neckConnector,headBindWorldGLTF,allowedClassIds:[CLASS_BY_FRAME[frame]],sourceActorScale,motionLimitsYawDegrees};
});
fs.mkdirSync(out);
for(const {src,relative} of copies){
 const target=path.join(out,relative);
 fs.mkdirSync(path.dirname(target),{recursive:true});
 try{fs.linkSync(src,target)}catch(error){
  if(!['EXDEV','EPERM','EACCES','ENOTSUP','EMLINK'].includes(error.code))throw error;
  fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL);
 }
}
fs.writeFileSync(path.join(out,MANIFEST),JSON.stringify({schema:SCHEMA,version:1,sourceReviewSHA256:hashFile(reviewPath),models,files},null,2)+'\n',{flag:'wx'});
const result=loadCustomStlLibrary(out);
console.log(JSON.stringify({root:out,...customStlSummary(result),baseFiles:baseReport.files,modelBytes:files.reduce((sum,r)=>sum+r.bytes,0),totalFiles:copies.length+1},null,2));
