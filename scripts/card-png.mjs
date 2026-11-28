import {crc32,deflateSync} from 'node:zlib';

function chunk(name,data){
 const body=Buffer.concat([Buffer.from(name),data]),length=Buffer.alloc(4),sum=Buffer.alloc(4);
 length.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(body));
 return Buffer.concat([length,body,sum]);
}

// Median-cut each alpha level separately so even a small lamp keeps its hue,
// while antialiased edges stay transparent on any card background.
function box(colours){
 const lo=[255,255,255],hi=[0,0,0];
 let weight=0;
 for(const c of colours){
  weight+=c.n;
  for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],c.rgb[k]);hi[k]=Math.max(hi[k],c.rgb[k])}
 }
 const range=hi.map((v,k)=>v-lo[k]),span=Math.max(...range);
 return {colours,axis:range.indexOf(span),score:span*Math.sqrt(Math.sqrt(weight))};
}
function assignPalette(colours,limit,palette){
 if(!colours.length)return;
 const boxes=[box(colours)];
 while(boxes.length<limit){
  let at=-1,best=0;
  for(let i=0;i<boxes.length;i++)if(boxes[i].score>best){best=boxes[i].score;at=i}
  if(at<0)break;
  const {colours:group,axis}=boxes[at];group.sort((a,b)=>a.rgb[axis]-b.rgb[axis]);
  const mid=(group[0].rgb[axis]+group.at(-1).rgb[axis])/2,split=group.findIndex(c=>c.rgb[axis]>mid);
  if(split<=0){boxes[at].score=0;continue}
  boxes[at]=box(group.slice(0,split));boxes.push(box(group.slice(split)));
 }
 for(const {colours:group} of boxes){
  const rgb=[0,0,0];let weight=0;
  for(const c of group){c.index=palette.length;weight+=c.n;for(let k=0;k<3;k++)rgb[k]+=c.rgb[k]*c.n}
  palette.push([...rgb.map(x=>Math.round(x/weight)),group[0].alpha]);
 }
}
export function encodePNG({width,height,rgba}){
 const palette=[[0,0,0,0]],lookup=new Map(),keys=new Uint32Array(width*height);
 for(let i=0,at=0;i<rgba.length;i+=4,at++){
  const alpha=rgba[i+3];if(!alpha)continue;
  const r=rgba[i],g=rgba[i+1],b=rgba[i+2],key=(((alpha<<7)+(r>>1))*128+(g>>1))*128+(b>>1);
  keys[at]=key;
  if(!lookup.has(key))lookup.set(key,{n:0,rgb:[r,g,b],alpha,index:0});
  lookup.get(key).n++;
 }
 const opacityGroups=new Map();
 for(const c of lookup.values()){
  if(!opacityGroups.has(c.alpha))opacityGroups.set(c.alpha,[]);
  opacityGroups.get(c.alpha).push(c);
 }
 const edgeBudget=16;
 for(const [alpha,group] of opacityGroups)assignPalette(group,alpha===255?255-edgeBudget*(opacityGroups.size-1):edgeBudget,palette);
 const rows=Buffer.alloc((width+1)*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)
  rows[y*(width+1)+1+x]=lookup.get(keys[y*width+x])?.index||0;
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=3;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),
  chunk('PLTE',Buffer.from(palette.flatMap(c=>c.slice(0,3)))),chunk('tRNS',Buffer.from(palette.map(c=>c[3]))),
  chunk('IDAT',deflateSync(rows,{level:8})),chunk('IEND',Buffer.alloc(0))]);
}
