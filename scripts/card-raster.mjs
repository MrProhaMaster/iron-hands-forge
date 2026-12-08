// Offline orthographic catalogue photography. Vertices are in the source's Y-up rest pose.
import {encodePNG} from './card-png.mjs';
import {Vector3} from '../app/web/vendor/three.module.js';
import {classifyMaterialRole} from '../shared/appearance.mjs';

const width=160, height=144, factor=2, w=width*factor, h=height*factor;
const palette={
 armor:[145,158,174], metal:[189,194,199], trim:[191,163,111], rubber:[56,62,67],
 cloth:[133,112,89], leather:[105,79,64], skin:[182,146,126], lenses:[255,52,44],
 glass:[108,139,160], beard:[87,77,70], gold:[196,154,79], bone:[204,192,165],
 green:[68,219,144], amber:[255,202,79], white:[184,186,181],
};

// SM2's material family describes the entire asset. For example the same
// default_*_visor_01 is assigned to the shell, respirator and both eye inserts.
export function cardMaterialRole(part){
 const material=part.material.toLowerCase(), mesh=part.name.toLowerCase();
 if(part.role&&Object.hasOwn(palette,part.role))return part.role;
 if(/^m_cover_clear_/.test(material))return 'glass';
 if(/^m_recessed_|^lens(?:es|e)?_ch_/.test(material))return 'lenses';
 if(/(?:^|_)lens(?:e|es)?(?:_\d+)?$/.test(mesh))return 'lenses';
 if(/^glass(?:\d+| [a-z]+)?_ch_/.test(material)||/(?:^|_)glass(?:\d+|_visor|_\d+)?$/.test(mesh))return 'glass';
 if(/^ruby_ch_|(?:^|_)ruby$/.test(material)||/(?:^|_)ruby$/.test(mesh))return 'ruby';
 if(/^lamp_ch_/.test(material))return 'amber';
 if(/brass|gold|bronze/.test(material))return 'gold';
 if(/bone|parchment|skull/.test(material))return 'bone';
 if(/teeth|ivory|paper/.test(material))return 'white';
 if(/^green_|^cc_green_/.test(material))return 'green';
 // Generic optic and visor names can describe a housing. Only explicitly
 // optical surfaces above receive lens paint.
 const role=classifyMaterialRole(material,mesh);
 return role==='lenses'||role==='glass'?'armor':role;
}
function colour(part){
 const role=cardMaterialRole(part);
 if(role==='lenses'||role==='glass'){
  const tint=String(part.opticalColor||part.material).toLowerCase();
  if(/yellow|amber/.test(tint))return palette.amber;
  if(/green/.test(tint))return palette.green;
  if(/red/.test(tint)||role==='lenses')return palette.lenses;
 }
 return role==='ruby'?palette.lenses:palette[role];
}
function axes(slot, center, hint){
 let az=.30, el=.12;
 if(/PAULDRON|GAUNTLET|GREAVE/.test(slot)){
  const sign=Math.abs(center[0])>.01?Math.sign(center[0]):slot.startsWith('LEFT')?1:-1;
  az=sign*(slot.includes('PAULDRON')?1.05:slot.includes('GAUNTLET')?.70:.35);
  el=.11;
  if(hint==='gorgon-casting'||hint==='proha-casting'){
   az=sign*1.39;
   el=hint==='gorgon-casting'?.37:.91;
  }
 }else if(/BACKPACK|CLOAK|COAT/.test(slot)||(/VANITY|MODDED/.test(slot)&&/backpack|jetpack|powerplant|cloak|cape/i.test(hint))){
  az=2.80; el=.16;
 }else if(/HEAD|HELM/.test(slot)){az=.25;el=.055}
 const [sa,ca,se,ce]=[Math.sin(az),Math.cos(az),Math.sin(el),Math.cos(el)];
 return [[ca,0,-sa],[-sa*se,ce,-ca*se],[sa*ce,se,ca*ce]];
}
// A held shield is tilted on the arm. Pick its broad face for a stand-alone item portrait.
function shieldAxes(parts,defaultAxes){
 const cov=new Float64Array(9);
 for(const {position:p,indices} of parts){
  for(let k=0;k<indices.length;k+=3){
   const a=indices[k]*3,b=indices[k+1]*3,c=indices[k+2]*3;
   const ab=[p[b]-p[a],p[b+1]-p[a+1],p[b+2]-p[a+2]],ac=[p[c]-p[a],p[c+1]-p[a+1],p[c+2]-p[a+2]];
   const n=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]],area=Math.hypot(...n);
   if(area>1e-12)for(let i=0;i<3;i++)for(let j=0;j<3;j++)cov[i*3+j]+=n[i]*n[j]/area;
  }
 }
 const v=new Vector3(...defaultAxes[2]);
 for(let i=0;i<12;i++){
  const {x,y,z}=v;
  v.set(cov[0]*x+cov[1]*y+cov[2]*z,cov[3]*x+cov[4]*y+cov[5]*z,cov[6]*x+cov[7]*y+cov[8]*z).normalize();
 }
 if(v.lengthSq()<.5)return defaultAxes;
 if(v.x<0)v.negate();
 const up=new Vector3(0,1,0);
 if(Math.abs(v.y)>.9)up.set(0,0,-1);
 const r=up.clone().cross(v).normalize(),u=v.clone().cross(r).normalize();
 return [r.toArray(),u.toArray(),v.toArray()];
}
function bounds(parts){
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const {position} of parts)for(let i=0;i<position.length;i+=3)
  for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],position[i+k]);hi[k]=Math.max(hi[k],position[i+k])}
 return {lo,hi,center:lo.map((n,i)=>(n+hi[i])*.5)};
}
// Give unusually flat or very dark portraits a bounded exposure adjustment.
// Measure only opaque subject pixels, so framing and the UI background do not affect it.
function balanceContrast(rgba){
 const histogram=new Uint32Array(256);
 let count=0;
 for(let i=0;i<rgba.length;i+=4){
  if(rgba[i+3]<224)continue;
  histogram[Math.round(.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2])]++;
  count++;
 }
 if(count<400)return;
 const percentile=fraction=>{
  let remaining=count*fraction;
  for(let value=0;value<256;value++){
   remaining-=histogram[value];
   if(remaining<=0)return value;
  }
  return 255;
 };
 const span=percentile(.95)-percentile(.05),median=percentile(.5);
 const gain=Math.min(1.9,32/Math.max(1,span)),lift=Math.max(0,Math.min(16,60-median));
 if(gain<=1&&!lift)return;
 const slope=Math.max(1,gain);
 for(let i=0;i<rgba.length;i+=4){
  if(!rgba[i+3])continue;
  const luma=.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2];
  if(luma<1)continue;
  const ratio=Math.max(0,median+(luma-median)*slope+lift)/luma;
  for(let c=0;c<3;c++)rgba[i+c]=Math.min(255,Math.round(rgba[i+c]*ratio));
 }
}
export function renderCard(parts,slot,hint,crop){
 const {center}=bounds(parts);
 const front=axes(slot,center,hint),[right,up,view]=hint==='shield'?shieldAxes(parts,front):front;
 let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
 const plate=slot==='CHEST'?parts.filter(p=>/cuirass|breastplate/i.test(p.name)):[];
 const chest=plate.length?plate:slot==='CHEST'?parts.filter(p=>/chest|torso/i.test(p.name)&&!/undersuit|rubber|hip|belt|leg|cloth|greave|thigh|_base\b/i.test(p.name+' '+p.material)):[];
 const project=part=>{
  const {position,normal,indices}=part;
  const base=colour(part),rgb=part.context?[105,116,128]:part.ornament&&base===palette.armor?palette.trim:base;
  const vertices=new Float32Array(position.length/3*4);
  for(let i=0,k=0;i<position.length;i+=3,k+=4){
   const x=position[i]-center[0],y=position[i+1]-center[1],z=position[i+2]-center[2];
   const px=x*right[0]+y*right[1]+z*right[2],py=x*up[0]+y*up[1]+z*up[2];
   vertices[k]=px;vertices[k+1]=py;vertices[k+2]=x*view[0]+y*view[1]+z*view[2]-(part.context?.018:0);
   const nx=normal[i],ny=normal[i+1],nz=normal[i+2];
   const rx=nx*right[0]+ny*right[1]+nz*right[2],uy=nx*up[0]+ny*up[1]+nz*up[2],vz=nx*view[0]+ny*view[1]+nz*view[2];
   const key=Math.max(0,-.44*rx+.66*uy+.61*vz),spec=Math.max(0,-.23*rx+.35*uy+.91*vz);
   vertices[k+3]=.36+.57*key+.11*Math.max(0,rx)+.25*spec**18+.13*(1-Math.abs(vz))**3;
  }
  if(!chest.length||chest.includes(part)){
   // Source accessors can contain isolated vertices meters from any actual triangle.
   for(let k=0;k<indices.length;k+=3){
    const a=indices[k]*4,b=indices[k+1]*4,c=indices[k+2]*4;
    if(Math.abs((vertices[b]-vertices[a])*(vertices[c+1]-vertices[a+1])-(vertices[b+1]-vertices[a+1])*(vertices[c]-vertices[a]))<1e-12)continue;
    for(const j of [a,b,c]){xmin=Math.min(xmin,vertices[j]);xmax=Math.max(xmax,vertices[j]);ymin=Math.min(ymin,vertices[j+1]);ymax=Math.max(ymax,vertices[j+1])}
   }
  }
  return {vertices,indices,rgb};
 };
 const data=parts.map(project);
 if(crop)[xmin,xmax,ymin,ymax]=crop;
 if(!Number.isFinite(xmin))throw Error('Part only has degenerate triangles');
 const scale=.88*Math.min(w/Math.max(1e-6,xmax-xmin),h/Math.max(1e-6,ymax-ymin));
 const pixels=new Uint32Array(w*h),depth=new Float32Array(w*h).fill(-Infinity);
 for(const {vertices:v,indices,rgb} of data){
  for(let i=0;i<v.length;i+=4){v[i]=(v[i]-(xmax+xmin)/2)*scale+w/2;v[i+1]=((ymax+ymin)/2-v[i+1])*scale+h/2;v[i+2]*=scale}
  for(let n=0;n<indices.length;n+=3){
   const a=indices[n]*4,b=indices[n+1]*4,c=indices[n+2]*4;
   const ax=v[a],ay=v[a+1],bx=v[b],by=v[b+1],cx=v[c],cy=v[c+1];
   const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
   if(Math.abs(det)<1e-7)continue;
   const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5)),x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)-.5));
   const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)),y1=Math.min(h-1,Math.floor(Math.max(ay,by,cy)-.5));
   const dax=(by-cy)/det,day=(cx-bx)/det,dbx=(cy-ay)/det,dby=(ax-cx)/det;
   for(let y=y0;y<=y1;y++){
    let wa=dax*(x0+.5-cx)+day*(y+.5-cy),wb=dbx*(x0+.5-cx)+dby*(y+.5-cy);
    for(let x=x0;x<=x1;x++,wa+=dax,wb+=dbx){
     const wc=1-wa-wb;
     if(wa<0||wb<0||wc<0)continue;
     const z=wa*v[a+2]+wb*v[b+2]+wc*v[c+2],at=y*w+x;
     if(z<=depth[at])continue;
     depth[at]=z;const l=wa*v[a+3]+wb*v[b+3]+wc*v[c+3];
     pixels[at]=Math.min(255,rgb[0]*l)|Math.min(255,rgb[1]*l)<<8|Math.min(255,rgb[2]*l)<<16;
    }
   }
  }
 }
 const rgba=Buffer.alloc(width*height*4);let visible=0;
 let usedLeft=width,usedRight=0,usedTop=height,usedBottom=0;
 for(let y=0,t=0;y<height;y++)for(let x=0;x<width;x++,t+=4){
  let r=0,g=0,b=0,count=0;
  for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
   const pos=(y*2+dy)*w+x*2+dx,p=pixels[pos];
   if(!p)continue;
   // Contact shading where raised plates meet the underlying shell.
   const z=depth[pos],occlusion=[-3,3,-3*w,3*w].reduce((sum,offset)=>{
    const dz=depth[pos+offset]-z;return sum+(dz>1.7&&dz<15?.052:0);
   },0);
   r+=(p&255)*(1-occlusion);g+=((p>>>8)&255)*(1-occlusion);b+=((p>>>16)&255)*(1-occlusion);count++;
  }
  if(!count)continue;
  usedLeft=Math.min(usedLeft,x);usedRight=Math.max(usedRight,x);usedTop=Math.min(usedTop,y);usedBottom=Math.max(usedBottom,y);
  visible++;rgba[t]=Math.round(r/count);rgba[t+1]=Math.round(g/count);rgba[t+2]=Math.round(b/count);rgba[t+3]=Math.round(255*count/4);
 }
 if(!visible)throw Error('Geometry did not produce visible pixels');
 if(!crop&&visible<width*height*.12&&Math.max((usedRight-usedLeft)/width,(usedBottom-usedTop)/height)<.66){
  const cx=(xmax+xmin)/2,cy=(ymax+ymin)/2;
  return renderCard(parts,slot,hint,[cx+(usedLeft*2-w/2-4)/scale,cx+(usedRight*2-w/2+4)/scale,cy-(usedBottom*2-h/2+4)/scale,cy-(usedTop*2-h/2-4)/scale]);
 }
 balanceContrast(rgba);
 return encodePNG({width,height,rgba});
}
