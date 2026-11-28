/** SM2 shield sockets and close stowage against the actual selected armour surfaces. */
import {Matrix4, Quaternion, Vector3} from '../app/web/vendor/three.module.js';

const shieldModel = 'astartes_combat_shield';
// Local bind matrices of shield_spine_pose relative to each fallback parent in
// the verified retail Bulwark. These also work in the mod's Z-up constructors.
const fallbackSockets = {
 powerplant_backpack: [-0.005567562,0.999982830,-0.001815141,0, -0.014722471,0.001733003,0.999890100,0, 0.999876140,0.005593674,0.014712570,0, 0.093,0,0.038,1],
 BACKup: [-0.001815141,0.005567562,-0.999982830,0, 0.999890100,0.014722471,-0.001733003,0, 0.014712570,-0.999876140,-0.005593674,0, 0.277881280,-0.551721040,0,1]
};
export function shieldAttachment(document, model, original, mode, firearmGrip=null) {
 if (model !== shieldModel) return original;
 if (mode==='arm') {
  // The shield gait animates this locator directly in the equipped weapon pose.
  if (firearmGrip==='pistol') return original;
  // On a two-handed Astartes loadout the shield follows the outside of the
  // supporting forearm. This clearance was checked against every Bulwark long gun.
  if (firearmGrip==='two-handed') return {...original,followNodeName:'ARM2L',position:[-.419607,.224917,.421256],rotation:[-.9782597,-.1448241,.1407678,.0471002]};
  // The game drives the raised shield stance separately. In the neutral Forge pose
  // the native locator sits inside ARM2L. Seat the inner face against the outer cuff.
  const {world}=nodeWorlds(document.nodes);
  const byName=new Map(document.nodes.map((n,i)=>[n.name,i]));
  const at=name=>new Vector3().setFromMatrixPosition(world(byName.get(name)));
  for(const name of [original.followNodeName,'ARM2L','HANDL','clavicleL','clavicleR','HEAD','BACKup']){
   if(!byName.has(name)) throw Error('Missing shield arm landmark: '+name);
  }
  const forearm=at('HANDL').sub(at('ARM2L')).normalize();
  const inward=at('clavicleR').sub(at('clavicleL')).normalize();
  inward.addScaledVector(forearm,-inward.dot(forearm)).normalize();
  const up=at('HEAD').sub(at('BACKup')).normalize();
  const across=up.cross(inward).normalize(), vertical=inward.clone().cross(across).normalize();
  const orientation=new Matrix4().makeBasis(across,vertical,inward);
  const socketWorld=new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(world(byName.get(original.followNodeName))));
  const rotation=socketWorld.invert().multiply(new Quaternion().setFromRotationMatrix(orientation)).normalize();
  return {...original,rotation:rotation.toArray()};
 }
 const socket = document.nodes.find(n=>n.name==='shield_spine_pose');
 const parent = socket?.name || Object.keys(fallbackSockets).find(name=>document.nodes.some(n=>n.name===name));
 if (!parent) throw Error('This frame has no backpack or upper spine attachment.');
 const local = socket ? new Matrix4() : new Matrix4().fromArray(fallbackSockets[parent]);
 // The decorated front of the shield faces actor -Z. Turn it outwards on the pack.
 local.multiply(new Matrix4().makeRotationY(Math.PI));
 const position=new Vector3(), rotation=new Quaternion();
 local.decompose(position,rotation,new Vector3());
 return {...original,followNodeName:parent,position:position.toArray(),rotation:rotation.normalize().toArray()};
}

function nodeWorlds(nodes) {
 const parent=new Map(), cache=new Map();
 nodes.forEach((n,i)=>(n.children||[]).forEach(c=>parent.set(c,i)));
 function world(i) {
  if (cache.has(i)) return cache.get(i);
  const node=nodes[i], m=node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
   new Vector3(...(node.translation||[0,0,0])), new Quaternion(...(node.rotation||[0,0,0,1])), new Vector3(...(node.scale||[1,1,1])));
  if (parent.has(i)) m.premultiply(world(parent.get(i)));
  cache.set(i,m);
  return m;
 }
 return {world,parent};
}

function accessor(doc,bin,index) {
 const a=doc.accessors[index], v=doc.bufferViews[a.bufferView];
 const Type={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
 const width=a.type==='VEC3'?3:1, stride=v.byteStride/Type.BYTES_PER_ELEMENT||width;
 return {data:new Type(bin.buffer,bin.byteOffset+(v.byteOffset||0)+(a.byteOffset||0),(a.count-1)*stride+width),stride,count:a.count};
}

function geometry(doc,bin,nodes,world,intoSocket) {
 const geometries=[];
 for (const id of nodes) {
  const node=doc.nodes[id], mesh=doc.meshes[node.mesh];
  const transform=new Matrix4().multiplyMatrices(intoSocket,world(id)).elements;
  for (const p of mesh.primitives) {
   if ((p.mode??4)!==4 || p.indices===undefined) continue;
   const coords=accessor(doc,bin,p.attributes.POSITION), indices=accessor(doc,bin,p.indices);
   const xyz=new Float32Array(coords.count*3);
   for(let i=0,at=0;i<coords.count;i++,at+=coords.stride){
    const x=coords.data[at], y=coords.data[at+1], z=coords.data[at+2], j=i*3;
    xyz[j]=transform[0]*x+transform[4]*y+transform[8]*z+transform[12];
    xyz[j+1]=transform[1]*x+transform[5]*y+transform[9]*z+transform[13];
    xyz[j+2]=transform[2]*x+transform[6]*y+transform[10]*z+transform[14];
   }
   geometries.push({xyz,indices});
  }
 }
 return geometries;
}

// Conservative triangle envelopes. A covered cell stores the nearest/farthest depth
// bound of its clipped triangle. Include edge-on triangles and surfaces between vertices.
function raster(geometries, grid, shield) {
 const {xmin,ymin,nx,ny,cell,gap}=grid, radius=cell*.5+(shield?0:gap);
 const field=new Float32Array(nx*ny).fill(shield?-Infinity:Infinity);
 for (const {xyz,indices} of geometries) {
  for (let i=0;i<indices.count;i+=3) {
   const ai=3*indices.data[i*indices.stride], bi=3*indices.data[(i+1)*indices.stride], ci=3*indices.data[(i+2)*indices.stride];
   const x=xyz[ai], y=xyz[ai+1], z=xyz[ai+2], bx=xyz[bi], by=xyz[bi+1], bz=xyz[bi+2], cx=xyz[ci], cy=xyz[ci+1], cz=xyz[ci+2];
   const l=Math.max(0,Math.ceil((Math.min(x,bx,cx)-radius-xmin)/cell)), r=Math.min(nx-1,Math.floor((Math.max(x,bx,cx)+radius-xmin)/cell));
   const b=Math.max(0,Math.ceil((Math.min(y,by,cy)-radius-ymin)/cell)), t=Math.min(ny-1,Math.floor((Math.max(y,by,cy)+radius-ymin)/cell));
   if(l>r||b>t) continue;
   const ux=bx-x, uy=by-y, vx=cx-x, vy=cy-y, area=ux*vy-uy*vx, sign=area<0?-1:1;
   const dx=Math.abs(area)>1e-15?((bz-z)*vy-(cz-z)*uy)/area:0;
   const dy=Math.abs(area)>1e-15?(ux*(cz-z)-vx*(bz-z))/area:0;
   const vertexBound=shield?Math.max(z,bz,cz):Math.min(z,bz,cz);
   const dz=(Math.abs(dx)+Math.abs(dy))*radius*(shield?1:-1);
   const marginA=radius*(Math.abs(ux)+Math.abs(uy)),marginB=radius*(Math.abs(vx-ux)+Math.abs(vy-uy)),marginC=radius*(Math.abs(vx)+Math.abs(vy));
   for(let j=b;j<=t;j++){
    const qy=ymin+j*cell-y;
    for(let k=l;k<=r;k++){
     const qx=xmin+k*cell-x;
     if(sign*(ux*qy-uy*qx)<-marginA || sign*((vx-ux)*(qy-uy)-(vy-uy)*(qx-ux))<-marginB || sign*(vy*qx-vx*qy)<-marginC) continue;
     const plane=z+dx*qx+dy*qy+dz;
     const value=Math.abs(area)<=1e-15 ? vertexBound : shield?Math.min(vertexBound,plane):Math.max(vertexBound,plane);
     const index=j*nx+k;
     field[index]=shield?Math.max(field[index],value):Math.min(field[index],value);
    }
   }
  }
 }
 return field;
}

export function fitEquippedShield(doc,bin,selectedNodes,firearmGrip=null) {
 const rootId=doc.nodes.findIndex(n=>n.extras?.forgeAttachmentRoot&&n.extras.sourceModelId===shieldModel);
 if(rootId<0) return null;
 const root=doc.nodes[rootId], {world,parent}=nodeWorlds(doc.nodes);
 const mode=['shield_pos','ARM2L'].includes(root.extras.followNodeName)?'arm':'backpack';
 if(mode==='arm'&&firearmGrip){
  root.extras.forgeShieldFit=firearmGrip==='pistol'?{mode,nativeAnimatedSocket:true}:{mode,supportForearm:true};
  return root.extras.forgeShieldFit;
 }
 const shieldNodes=[], obstacles=[];
 for(const i of selectedNodes){
  const n=doc.nodes[i];
  if(n.extras?.sourceModelId===shieldModel&&n.extras.forgeActorAttachment) shieldNodes.push(i);
  else if(!/_decal$/i.test(doc.meshes[n.mesh].name||'')) obstacles.push(i);
 }
 if(!shieldNodes.length||!obstacles.length) return null;
 // Actor +Z points towards its supporting surface at either mounting point.
 const frame=world(rootId), intoSocket=frame.clone().invert();
 const shield=geometry(doc,bin,shieldNodes,world,intoSocket);
 let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
 for(const g of shield)for(let i=0;i<g.xyz.length;i+=3){
  xmin=Math.min(xmin,g.xyz[i]);xmax=Math.max(xmax,g.xyz[i]);ymin=Math.min(ymin,g.xyz[i+1]);ymax=Math.max(ymax,g.xyz[i+1]);
 }
 // Larger armour details on stowed packs merit a finer grid. Keep the active
 // stance tolerance for the animation-driven gauntlet.
 const cell=mode==='backpack'?.002:.006, gap=mode==='backpack'?.002:.003;
 const grid={cell,gap,xmin:xmin-cell,ymin:ymin-cell,nx:Math.ceil((xmax-xmin)/cell)+3,ny:Math.ceil((ymax-ymin)/cell)+3};
 const inside=raster(shield,grid,true), outside=raster(geometry(doc,bin,obstacles,world,intoSocket),grid,false);
 let outward=-Infinity;
 for(let i=0;i<inside.length;i++) if(Number.isFinite(inside[i])&&Number.isFinite(outside[i])) outward=Math.max(outward,inside[i]-outside[i]+gap);
 if(!Number.isFinite(outward))return null;
 const delta=new Vector3(0,0,-outward).applyMatrix4(frame).applyMatrix4(world(parent.get(rootId)).clone().invert());
 root.translation=delta.toArray();
 root.extras.forgeShieldFit={mode,minimumClearance:gap,depthAdjustment:outward,gridSize:cell};
 return root.extras.forgeShieldFit;
}
