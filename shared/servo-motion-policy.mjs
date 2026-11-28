/** Shared native-helper exclusion for the already applied startup servo pose.
 * Body gait time, contacts and channels are preserved. Generic servo/tube
 * channels must not overwrite variant-specific target helper bind lengths.
 */
export function filterServoMotionChannels(channels,servoPoseApplied=false,equippedFirearm=false){
 if(!Array.isArray(channels))throw new TypeError('Motion channels must be an array');
 if(!servoPoseApplied)return channels;
 return channels.filter(({name=''})=>{
  if(equippedFirearm&&(name==='Gun_pose'||name==='GUN_ANIM'))return true;
  return !/^(?:hand_|gun_|tube_|techtube_)/i.test(name);
 });
}
