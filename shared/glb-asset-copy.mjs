const fail=message=>{throw Error('Embedded GLB asset: '+message)};
export function copyAsset(target,source,addView,{materialExtras=()=>({}),meshExtras={}}={}){
 const {json:doc,bin}=source;
 function remap(key,callback){
  const seen=new Map();return i=>{
   if(seen.has(i))return seen.get(i);
   const input=doc[key]?.[i];if(!input)fail('missing '+key+' entry '+i);
   const value=callback(structuredClone(input));
   const list=target[key]??=[],index=list.length;list.push(value);seen.set(i,index);return index;
  };
 }
 const viewMap=new Map();
 function view(i){
  if(viewMap.has(i))return viewMap.get(i);
  const v=doc.bufferViews?.[i],start=v?.byteOffset??0;
  if(!v||v.buffer!==0||v.extensions||start+v.byteLength>bin.length)fail('invalid or unsupported buffer view');
  const index=addView(bin.subarray(start,start+v.byteLength),v.target);
  if(v.byteStride!==undefined)target.bufferViews[index].byteStride=v.byteStride;
  viewMap.set(i,index);return index;
 }
 const accessor=remap('accessors',a=>{
  if(a.bufferView!==undefined)a.bufferView=view(a.bufferView);
  if(a.sparse){a.sparse.indices.bufferView=view(a.sparse.indices.bufferView);a.sparse.values.bufferView=view(a.sparse.values.bufferView)}
  return a;
 });
 const image=remap('images',im=>{if(im.uri||im.bufferView===undefined)fail('images must be embedded');im.bufferView=view(im.bufferView);return im});
 const sampler=remap('samplers',s=>s);
 const texture=remap('textures',t=>{
  if(t.source!==undefined)t.source=image(t.source);
  if(t.sampler!==undefined)t.sampler=sampler(t.sampler);
  for(const ext of Object.values(t.extensions||{}))if(ext.source!==undefined)ext.source=image(ext.source);
  return t;
 });
 function patchTextures(value){
  for(const [k,entry] of Object.entries(value)){
   if(!entry||typeof entry!=='object')continue;
   if(/Texture$/i.test(k)&&Number.isInteger(entry.index))entry.index=texture(entry.index);
   else patchTextures(entry);
  }
 }
 const material=remap('materials',m=>{
  patchTextures(m);m.extras={...m.extras,...materialExtras(m)};return m;
 });
 const mesh=remap('meshes',m=>{
  for(const p of m.primitives){
   if(p.extensions)fail('unsupported primitive extension');
   if(p.indices!==undefined)p.indices=accessor(p.indices);
   if(p.material!==undefined)p.material=material(p.material);
   p.attributes=Object.fromEntries(Object.entries(p.attributes).map(([k,v])=>[k,accessor(v)]));
   if(p.targets)p.targets=p.targets.map(t=>Object.fromEntries(Object.entries(t).map(([k,v])=>[k,accessor(v)])));
  }
  m.extras={...m.extras,...meshExtras};return m;
 });
 for(const key of ['extensionsUsed','extensionsRequired'])if(doc[key]?.length)target[key]=[...new Set([...(target[key]||[]),...doc[key]])];
 return {accessor,material,mesh};
}

