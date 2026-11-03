import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import custom from '../shared/custom-stl-library.cjs';

const {MANIFEST,SCHEMA,CLASS_BY_FRAME,IDS,modelPath,loadCustomStlLibrary,augmentCustomStlRegistry,restrictedCustomStlSelection,customStlSummary}=custom;
const {Tactical:TACTICAL,AstartesTerminator:TERMINATOR}=CLASS_BY_FRAME;
const SHA=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const identity=[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];

test('optional offline helmet library checks asset integrity and limits selection to the fitted body frame',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-custom-stl-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 assert.equal(loadCustomStlLibrary(root).ready,false);
 const files=[];
 function resource(relative){
  const target=path.join(root,relative), content=Buffer.from(relative);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,content);
  const sha256=SHA(content);
  files.push({path:relative,bytes:content.length,sha256});
  return sha256;
 }
 const models=IDS.map(id=>{
  const term=id.startsWith('T'), frame=term?'AstartesTerminator':'Tactical', glb=modelPath(id);
  const row={id,name:'Helmet '+id,frame,glb,glbSHA256:resource(glb),headBindWorldGLTF:identity,allowedClassIds:[CLASS_BY_FRAME[frame]],sourceActorScale:term?1.15:1};
  if(term&&Number(id.slice(1))<=11){
   const connector=modelPath(id,true);
   row.neckConnector={glb:connector,glbSHA256:resource(connector),actorScaleApplied:false};
  }
  return row;
 });
 fs.writeFileSync(path.join(root,MANIFEST),JSON.stringify({schema:SCHEMA,version:1,sourceReviewSHA256:SHA('review manifest'),models,files}));
 const library=loadCustomStlLibrary(root);
 assert.deepEqual(customStlSummary(library),{ready:true,helmets:60,connectors:11,tactical:44,terminator:16});
 const registry={classes:[TACTICAL,TERMINATOR,'PVE_PVP_CHARACTER_MOD_2'].map(id=>({id,slots:[{id:'HELMET',options:[{id:'original'}]}],initialSelection:{HELMET:'original'}}))};
 const augmented=augmentCustomStlRegistry(registry,library);
 assert.deepEqual(augmented.classes.map(c=>c.slots[0].options.length),[45,17,1]);
 assert.deepEqual(augmented.classes.map(c=>c.initialSelection.HELMET),['original','original','original']);
 assert.equal(augmented.classes[0].slots[0].options[1].sourceLabel,'Custom STL');
 assert.equal(registry.classes[0].slots[0].options.length,1);
 assert.deepEqual(restrictedCustomStlSelection(library,TACTICAL,'HELMET','custom-stl:T06')?.allowedClassIds,[TERMINATOR]);
 assert.equal(restrictedCustomStlSelection(library,TERMINATOR,'HELMET','custom-stl:T06'),null);
 assert.equal(restrictedCustomStlSelection(library,TACTICAL,'CHEST','custom-stl:T06'),null);
 const target=path.join(root,modelPath('IH01')), corrupted=fs.readFileSync(target);
 corrupted[0]^=1;
 fs.writeFileSync(target,corrupted);
 const changed=new Date(Date.now()+5000);
 fs.utimesSync(target,changed,changed);
 assert.throws(()=>loadCustomStlLibrary(root),/Custom STL checksum mismatch/);
});
