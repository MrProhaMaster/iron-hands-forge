import {restoreFactionOutfit} from '/shared/faction-outfit.mjs';
import {clearRetiredGrooming} from '/shared/part-exclusions.mjs';
import {classHasPreviewMotion} from '/shared/motion-policy.mjs';
import {normalizeRecipe,encodeRecipe,decodeRecipe} from '/shared/recipe-codec.mjs';
const $=id=>document.getElementById(id);
async function request(url,options){const response=await fetch(url,options),result=await response.json();if(!response.ok)throw Error(result.error||'The action failed.');return result}
const post=(url,value)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
const message=(element,text)=>{element.textContent=text};
const friendly=error=>({CHECKSUM_MISMATCH:'The code is damaged: its integrity check failed.',MALFORMED_CODE:'Paste the complete code beginning with IHF1.',LIMIT_EXCEEDED:'The build exceeds the size limit.',NON_CANONICAL_JSON:'This code format is not supported.',INVALID_COMPRESSION:'The code is truncated or damaged.',INVALID_SCHEMA:'The code contains unsupported fields or values.'}[error.code]||error.message);
export function attachForgeTools(ctx){
 const host=document.createElement('div');host.innerHTML=`<dialog id="recipe-dialog" aria-labelledby="recipe-title"><form method="dialog" class="dialog-heading"><h2 id="recipe-title">Transfer build</h2><button aria-label="Close build code">Close</button></form><p class="quiet">The code stores selected parts, colours and motion. Build codes use the armour library included with this release.</p><div class="dialog-actions"><button id="code-soldier">Soldier code</button><button id="code-roster">Squad code</button></div><label class="field">IHF1 code<textarea id="recipe-code" rows="5" maxlength="65536" spellcheck="false" placeholder="IHF1...."></textarea></label><div class="dialog-actions"><button id="copy-code">Copy</button><button id="import-code" class="primary">Import</button><button id="export-json">Save JSON</button><button id="build-model">Prepare GLB</button></div><p id="recipe-message" role="status"></p></dialog><dialog id="settings-dialog" aria-labelledby="settings-title"><form method="dialog" class="dialog-heading"><h2 id="settings-title">Resources</h2><button aria-label="Close settings">Close</button></form><form id="data-form"><label class="field">Optional prepared data folder<input id="data-root" type="text" spellcheck="false" required placeholder="Path to another armour library"></label><p class="quiet">Armour is included and ready to use. Connect another prepared library only if you need custom resources.</p><div class="dialog-actions"><button class="primary" type="submit">Connect</button><button id="use-bundled" type="button">Use included armour</button></div><p id="settings-message" role="status"></p></form></dialog>`;document.body.append(host);
 if(ctx.singleWorkspace)$('code-roster').hidden=true;
 const dialog=$('recipe-dialog'),code=$('recipe-code'),status=$('recipe-message');let currentRecipe=null,codeGeneration=0;
 const motion=()=>ctx.getMotion();
 function completeSelection(s){const selection={...s.selection},c=ctx.getCatalog().armor.classes.find(c=>c.id===s.classId);if(!c)return selection;const usable=o=>!(o.equipmentActorMeshes?.length&&!o.meshes?.length)&&(!o.meshes?.length||o.resolvedObjectIds?.length);for(const slot of c.slots){if(selection[slot.id])continue;let option=slot.options.find(o=>o.id===c.initialSelection?.[slot.id]&&usable(o))||slot.options.find(usable);if(c.faction!=='chaos'&&slot.id==='HELMET'){const closed=slot.options.find(o=>/helmet_.*common_01$/.test(o.id)&&usable(o));if(closed)option=closed}if(option)selection[slot.id]=option.id}return selection}
 function recipe(kind){const c=ctx.getCatalog();if(!c.armor.classes.length)throw Error('The armour library is unavailable. Extract the complete application folder and restart.');const source=kind==='soldier'?[ctx.getSoldiers()[ctx.getActive()]]:ctx.getSoldiers();return normalizeRecipe({schema:'iron-hands-forge',version:1,kind,catalog:{game:'SM2',build:String(c.gameBuild||'unknown'),...(c.registryFingerprint?{signature:c.registryFingerprint}:{})},soldiers:source.map((s,i)=>{const result={id:s.id,role:s.role,classId:s.classId,selection:completeSelection(s),paint:{...s.paint},...(s.shieldMount?{shieldMount:s.shieldMount}:{}),...(s.appearance?{appearance:structuredClone(s.appearance)}:{})};if(classHasPreviewMotion(c.motionBindings,s.classId))result.motion=kind==='soldier'||i===ctx.getActive()?motion():s.motion||{gait:'walk',stance:'unarmed',speedPct:100,inPlace:true};return result})})}
 async function make(kind){const generation=++codeGeneration;try{const r=recipe(kind),encoded=await encodeRecipe(r);if(generation!==codeGeneration)return;currentRecipe=r;code.value=encoded;message(status,encoded.length>1900?'Code ready. For a long build, saving a JSON file may be easier.':'Code ready: '+encoded.length+' characters.')}catch(e){if(generation===codeGeneration)message(status,friendly(e))}}
 $('share-build').onclick=async()=>{dialog.showModal();code.value='';currentRecipe=null;await make('soldier');code.focus()};code.oninput=()=>{codeGeneration++;currentRecipe=null};
 $('code-soldier').onclick=()=>make('soldier');$('code-roster').onclick=()=>make('roster');
 $('copy-code').onclick=async()=>{try{if(!code.value)await make('soldier');if(!code.value)return;await navigator.clipboard.writeText(code.value);message(status,'Code copied.')}catch{code.focus();code.select();message(status,'Copy the selected code with Ctrl+C.')}};
 $('import-code').onclick=async()=>{
  try{
   const restored=await decodeRecipe(code.value.trim()),catalog=ctx.getCatalog();
   if(!catalog.armor.classes.length)throw Error('The armour library is unavailable. Your code remains in the field.');
   let factionRepaired=false;
   for(const marine of restored.soldiers){
    const frame=catalog.armor.classes.find(c=>c.id===marine.classId);
    if(!frame?.available)throw Error('This class is not supported: '+marine.classId);
    if(catalog.configured&&!catalog.manifest.assets.some(asset=>asset.asset===frame.tpl))throw Error('The verified model is not connected for this class: '+marine.classId);
    clearRetiredGrooming(marine.selection,frame);
    if(restoreFactionOutfit(marine,frame))factionRepaired=true;
    for(const [slot,id] of Object.entries(marine.selection)){
     const option=frame.slots.find(section=>section.id===slot)?.options.find(o=>o.id===id);
     if(!option)throw Error('This catalogue has no part for '+slot+': '+id);
     if(catalog.configured&&(option.forgeUnavailable||option.meshes?.length&&!option.resolvedObjectIds?.length||option.equipmentActorMeshes?.length&&!option.meshes?.length))throw Error('This part is unavailable for preview: '+id);
    }
   }
   await ctx.importRecipe(restored);
   if(ctx.singleWorkspace&&restored.soldiers.length>1){
    await make('soldier');message(status,'Opened the first marine from the legacy squad.');return;
   }
   currentRecipe=restored;
   if(factionRepaired)code.value=await encodeRecipe(restored);
   let notice=catalog.configured?'Build restored.':'Code accepted. Restore the included armour library to preview it.';
   if(factionRepaired)notice+=' Retired or opposing-faction choices were reset for this frame.';
   if(restored.catalog.signature&&catalog.registryFingerprint&&restored.catalog.signature!==catalog.registryFingerprint)notice+=' The catalogue version differs; review the result.';
   message(status,notice);
  }catch(e){message(status,friendly(e))}
 };
 $('export-json').onclick=async()=>{try{const r=code.value.trim()?await decodeRecipe(code.value.trim()):recipe('soldier'),result=await post('/api/recipes/export',{recipe:r});code.value=result.code;currentRecipe=r;message(status,'JSON saved: '+result.file)}catch(e){message(status,friendly(e))}};
 $('build-model').onclick=async()=>{const button=$('build-model');button.disabled=true;try{const r=code.value.trim()?await decodeRecipe(code.value.trim()):recipe('soldier'),job=await post('/api/build',{recipe:r});message(status,'Preparing the model from local resources...');const check=async()=>{try{const state=await request('/api/jobs/'+job.id);if(state.status==='running'){setTimeout(check,700);return}button.disabled=false;message(status,state.status==='complete'?'GLB build ready: '+state.out:'Could not build the model: '+state.error)}catch(e){button.disabled=false;message(status,friendly(e))}};setTimeout(check,500)}catch(e){button.disabled=false;message(status,friendly(e))}};
 $('settings-open').onclick=async()=>{const settings=$('settings-dialog');settings.showModal();try{const data=await request('/api/settings');$('data-root').value=data.dataRoot;$('use-bundled').disabled=!data.bundledAvailable;message($('settings-message'),data.configured?(data.dataSource==='bundled'?'Included armour library is ready.':'Custom armour library is connected.'):'The armour library is incomplete. Restore the complete application folder.')}catch(e){message($('settings-message'),friendly(e))}};
 $('use-bundled').onclick=async()=>{try{await post('/api/settings',{useBundled:true});await ctx.reloadCatalog();message($('settings-message'),'Included armour library is ready.');$('settings-dialog').close()}catch(e){message($('settings-message'),friendly(e))}};
 $('data-form').onsubmit=async event=>{event.preventDefault();try{await post('/api/settings',{dataRoot:$('data-root').value.trim()});await ctx.reloadCatalog();message($('settings-message'),'Resources connected.');$('settings-dialog').close()}catch(e){message($('settings-message'),friendly(e))}};
}
