/** Resolve native skeleton, gait and optional equipped-melee grip across preview and export. */
export function resolveMotionBinding(config,classId,gait,stance,weaponId,options={}){
 if(config?.schema!=='iron-hands-forge-motion-bindings-v1'||config.version!==1)throw Error('Unsupported motion binding configuration');
 if(!['walk','run'].includes(gait)||!['unarmed','armed','melee'].includes(stance))throw Error('Unknown motion');
 const native=Object.hasOwn(config.classes||{},classId);
 const chaos=Object.hasOwn(config.chaosClasses||{},classId);
 const alias=!native&&!chaos&&Object.hasOwn(config.aliases||{},classId)?config.aliases[classId]:null;
 const sourceId=alias?.baseClassId||classId;
 const group=chaos?config.chaosClasses[classId]:Object.hasOwn(config.classes||{},sourceId)?config.classes[sourceId]:null;
 if(!group||group.status!=='validated'||alias&&(alias.status!=='source-backed-profile'||alias.asset!==group.asset||!alias.profileId||alias.profileId!==classId))throw Error('Movement is not verified for this class');
 const meleeWeapon=stance==='melee'?weaponId:undefined;
 const firearm=stance==='armed'?weaponId:undefined;
 const poseId=Object.hasOwn(config.weaponVariants||{},weaponId)?config.weaponVariants[weaponId]:weaponId;
 let clip,clipId,family;
 if(firearm!==undefined && firearm!==null){
  const carry=config.firearmCarry;
  if(typeof firearm!=='string'||!firearm.startsWith(chaos?'chaos-':'loyalist-')||!carry?.ids?.includes(poseId))throw Error('Firearm does not match the body frame faction or the prepared weapon catalogue');
  clip=carry.clips?.[gait];clipId=gait+'_'+firearm;
 }else if(stance==='melee'){
  const prefix=chaos?'chaos-':'loyalist-';
  if(typeof meleeWeapon!=='string'||!meleeWeapon.startsWith(prefix))throw Error('Melee weapon does not match the body frame faction');
  family=poseId.slice(prefix.length);
  const carry=config.meleeCarry;
  if(!carry?.families?.includes(family)||!Object.hasOwn(carry.clips||{},gait))throw Error('Unknown equipped melee motion');
  clip=carry.clips[gait];
  clipId=gait+'_melee_'+family;
 }else{
  const clipIds=chaos?config.classes?.[group.baseClassId]?.clipIds:group.clipIds;
  clipId=clipIds?.[gait]?.[stance];
  clip=config.clips?.[clipId];
 }
 if(!clip||clip.gait!==gait||clip.stance!==stance)throw Error('Motion binding does not match request');
 if(typeof clip.output!=='string'||!clip.output||clip.output.includes('\0')||clip.output.startsWith('/')||clip.output.includes('..')||clip.output.includes('\\')||clip.output.includes(':'))throw Error('Unsafe motion path');
 return{classId,asset:group.asset,clipId,...clip,bindingPolicy:firearm?'native-firearm-gait-and-hold':family?'native-gait-and-equipped-carry':alias?'source-backed-astartes-profile-preview':group.bindingPolicy||config.bindingPolicy,
  ...(alias?{bodyFrameAlias:{profileId:alias.profileId,baseClassId:sourceId,sourceModel:alias.sourceModel,preserveSourceTiming:true}}:{}),
  ...(firearm?{firearm,...(poseId!==firearm?{firearmPoseId:poseId}:{}),firearmCarryRevision:config.firearmCarry.revision,shieldOnArm:options.shieldOnArm===true}:{}),
  ...(family?{meleeWeapon,meleeFamily:family,meleeCarryRevision:config.meleeCarry.revision,
   ...(config.meleeCarry.clearanceFit?.classId===classId && config.meleeCarry.clearanceFit.family===family
    ?{meleeCarryFit:config.meleeCarry.clearanceFit.id}:{})}:{}),inheritedOnlyChannels:[...(config.inheritedOnlyChannels||[]),...(group.inheritedOnlyChannels||[])],canonicalGameFacialController:false};
}
/** Materialize only the selected native cycle, its timebase and hand tracks. */
export function resolveEquippedMotionData(data,binding){
 if(!binding?.firearm)return data;
 if(!data||data.firearmCarryRevision!==binding.firearmCarryRevision)throw Error('Equipped firearm motion revision mismatch');
 if(data.equippedFirearm){
  if(data.equippedFirearm!==binding.firearm||!!data.shieldOnArm!==!!binding.shieldOnArm)throw Error('Equipped firearm motion does not match the request');
  return data;
 }
 const entry=data.firearmGrips?.[binding.firearmPoseId||binding.firearm];
 if(!entry)throw Error('Equipped firearm grip is missing');
 const shield=binding.shieldOnArm&&entry.profile==='pistol';
 const profile=shield?'shield':entry.profile;
 const cycle=profile==='rifle'?data:data.firearmGaits?.[profile];
 const hold=data.firearmHolds?.[shield?entry.shieldPoseKey:entry.poseKey];
 if(!cycle?.channels?.length||!Array.isArray(cycle.times)||cycle.times.length!==cycle.frameCount||!hold?.joints)throw Error('Incomplete native firearm cycle or grip');
 const channels=cycle.channels.map(ch=>{
  const change=hold.joints[ch.name];
  if(!change)return ch;
  const rotations=change.rotations||Array(cycle.frameCount).fill(change.rotation);
  if(rotations.length!==cycle.frameCount||rotations.some(q=>!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)))throw Error('Invalid firearm rotations');
  const positions=change.positions||ch.positions;
  if(positions.length!==cycle.frameCount)throw Error('Invalid firearm translations');
  return {...ch,positions,rotations,rotationMode:change.rotations?'animated':'fixed',...(change.positions?{positionMode:'animated'}:{})};
 });
 const {firearmGrips,firearmHolds,firearmGaits,...meta}=cycle;
 return {...meta,clip:cycle.clip+'__'+binding.firearm,channels,firearmCarryRevision:data.firearmCarryRevision,
  equippedFirearm:binding.firearm,shieldOnArm:!!binding.shieldOnArm,firearmGait:profile,firearmHold:hold.sourceEntry};
}

export function motionPreviewChannels(data,binding){
 if(binding?.firearm)data=resolveEquippedMotionData(data,binding);
 if(!Array.isArray(data?.channels))throw Error('Invalid motion channels');
 const inherited=new Set(binding?.inheritedOnlyChannels||[]);
 const channels=data.channels.filter(c=>!(inherited.has(c.name)&&c.positionMode==='fixed'&&c.rotationMode==='fixed'));
 if(!binding?.meleeFamily)return channels;
 let grip=data.meleeGrips?.[binding.meleeFamily];
 if(!grip||!Array.isArray(data.times)||!data.times.length)throw Error('Equipped melee grip is missing');
 if(binding.meleeCarryFit){
  const fit=data.meleeCarryFits?.[binding.meleeCarryFit];
  if(!fit||!fit.ARM1R||data.meleeCarryRevision!==binding.meleeCarryRevision)throw Error('Equipped melee carry fit is unavailable');
  grip={...grip,...fit};
 }
 return channels.map(c=>{
  if(!Object.hasOwn(grip,c.name))return c;
  const samples=grip[c.name],n=data.times.length;
  if(!Array.isArray(samples.position)||samples.position.length!==3||!samples.position.every(Number.isFinite))throw Error('Invalid grip position');
  const rotations=samples.rotations||Array(n).fill(samples.rotation);
  if(rotations.length!==n||rotations.some(q=>!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)))throw Error('Invalid grip rotation');
  return {...c,positionMode:'fixed',rotationMode:samples.rotations?'animated':'fixed',positions:Array(n).fill(samples.position),rotations};
 });
}
export function classHasPreviewMotion(config,classId){
 try{for(const gait of ['walk','run'])for(const stance of ['unarmed','armed'])resolveMotionBinding(config,classId,gait,stance);return true}catch{return false}
}
