import * as THREE from 'three';

export function isEquippedWeaponMesh(object) {
  return object.isMesh && (object.userData.forgeSlot === 'FIREARM' || object.userData.forgeSlot === 'MELEE_WEAPON');
}

// A power fist is bound directly to the body rig. Use its rest joints so the
// same side is visible even on body frames with different rest orientations.
function orientGauntlet(group, mesh) {
  const joint = name => {
    const i = mesh.skeleton.bones.findIndex(bone => bone.name === name);
    if (i < 0) return null;
    return new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert());
  };
  const elbow = joint('ARM2R_glove'), knuckle = joint('R3_fing1_glove'), tip = joint('R3_fing3_glove');
  if (!elbow || !knuckle || !tip) return;
  const forward = knuckle.clone().sub(elbow).normalize();
  const normal = forward.clone().cross(knuckle.clone().sub(tip)).normalize();
  if (normal.lengthSq() < 0.5) return;
  const up = normal.clone().cross(forward);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(forward, up, normal).transpose());
}

/** A still view of the equipped item's native rest geometry, independent of the marine's pose. */
export function createWeaponProfile(model) {
  if (!model) return null;
  const profile = new THREE.Group();
  let rootScale = 1;
  const parts = new THREE.Group();
  // In the SM2 weapon assets, +Y is up and the barrel or blade runs along Z.
  // Looking at the -X flank also exposes the magazine on heavy weapons.
  parts.rotation.y = Math.PI / 2;
  profile.add(parts);
  model.updateWorldMatrix(true, true);
  const inverseRoots = new Map();
  model.traverse(source => {
    if (!isEquippedWeaponMesh(source)) return;
    let root = source.parent;
    while (root && root !== model && !root.userData.forgeAttachmentRoot) root = root.parent;
    // The power fist is a skinned armour replacement. Its geometry is authored
    // in the character's bind space, while rigid weapons have an attachment root.
    root ??= model;
    if (root === model && source.isSkinnedMesh && !parts.children.length) orientGauntlet(parts, source);
    if (!inverseRoots.has(root)) inverseRoots.set(root, root.matrixWorld.clone().invert());
    const copy = new THREE.Mesh(source.geometry, source.material);
    copy.name = source.name;
    copy.userData.forgeDisplayWeapon = true;
    copy.castShadow = copy.receiveShadow = true;
    if (!parts.children.length) {
      rootScale = root.matrixWorld.getMaxScaleOnAxis();
      profile.userData.weaponId = source.userData.forgeFirearm || source.userData.forgeMeleeWeapon || source.name;
    }
    copy.matrixAutoUpdate = false;
    copy.matrix.multiplyMatrices(inverseRoots.get(root), source.matrixWorld);
    parts.add(copy);
  });
  if (!parts.children.length) return null;
  profile.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(parts, true);
  const size = bounds.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.y);
  if (!(span > 0) || !Number.isFinite(span)) return null;
  const center = bounds.getCenter(new THREE.Vector3());
  profile.userData.worldSpan = rootScale * span;
  parts.scale.setScalar(1 / span);
  parts.position.copy(center).multiplyScalar(-1 / span);
  profile.updateMatrixWorld(true);
  return profile;
}

export function disposeWeaponProfile(profile) {
  // The live marine owns the shared geometry, materials and embedded textures.
  if (profile) {
    profile.removeFromParent();
    profile.clear();
  }
}
