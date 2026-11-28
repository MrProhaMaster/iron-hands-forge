import * as THREE from 'three';

// Cast upwards through the weapon's broad side. Alternate lanes also reach
// off-centre barrels, curved blades and the openings between a gauntlet's fingers.
function supportPoint(profile, bounds, fraction, parentWorld) {
  const size = bounds.getSize(new THREE.Vector3());
  const ray = new THREE.Raycaster();
  const up = new THREE.Vector3(0, 1, 0).transformDirection(parentWorld);
  const origin = new THREE.Vector3();
  const fromWorld = parentWorld.clone().invert();
  for (const offset of [0, -.045, .045, -.09, .09, -.15, .15]) {
    const x = bounds.min.x + size.x * (fraction + offset);
    for (const lane of [.5, .36, .64, .20, .80, .05, .95]) {
      origin.set(x, bounds.min.y - .2, bounds.min.z + size.z * lane).applyMatrix4(parentWorld);
      ray.set(origin, up);
      const hit = ray.intersectObject(profile, true)[0];
      if (hit) return hit.point.applyMatrix4(fromWorld);
    }
  }
  return null;
}

/** Build a pedestal in the same coordinate space as the positioned weapon. */
export function createWeaponStand(profile) {
  if (!profile) return null;
  profile.updateWorldMatrix(true, true, true);
  const parentWorld = profile.parent?.matrixWorld ?? new THREE.Matrix4();
  const parentInverse = parentWorld.clone().invert();
  const bounds = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  const corner = new THREE.Vector3();
  profile.traverse(part => {
    if (!part.isMesh) return;
    matrix.multiplyMatrices(parentInverse, part.matrixWorld);
    const positions = part.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) bounds.expandByPoint(corner.fromBufferAttribute(positions, i).applyMatrix4(matrix));
  });
  if (bounds.isEmpty()) return null;
  const width = bounds.max.x - bounds.min.x;
  const contacts = [.28, .72].map(f => supportPoint(profile, bounds, f, parentWorld)).filter(Boolean);
  if (!contacts.length) return null;
  const centre = new THREE.Vector3();
  for (const contact of contacts) centre.add(contact);
  centre.divideScalar(contacts.length);

  const stand = new THREE.Group();
  stand.name = 'Armour studio weapon stand';
  stand.userData.forgeWeaponContacts = contacts.map(point => point.toArray());
  const frame = new THREE.MeshStandardMaterial({color:0x485763, metalness:.62, roughness:.50});
  const steel = new THREE.MeshStandardMaterial({color:0x8b979e, metalness:.65, roughness:.42});
  const rubber = new THREE.MeshStandardMaterial({color:0x262d31, metalness:.05, roughness:.85});
  const add = (name, geometry, material, x, y, z) => {
    const part = new THREE.Mesh(geometry, material);
    part.name = name;
    part.userData.forgeWeaponStand = true;
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = true;
    stand.add(part);
    return part;
  };
  const cylinder = (radiusTop, radiusBottom, height) => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 20);
  const footWidth = THREE.MathUtils.clamp(width * .40, .24, .54);
  const foot = add('Foot', cylinder(footWidth * .46, footWidth * .5, .046), frame, centre.x, .023, centre.z);
  foot.scale.z = .72;
  const collar = add('Mast collar', cylinder(.065, .079, .064), steel, centre.x, .078, centre.z);
  collar.scale.z = .83;
  const beamY = Math.max(.15, bounds.min.y - .12);
  add('Mast', new THREE.BoxGeometry(.064, beamY - .095, .052), frame, centre.x, (beamY + .095) / 2, centre.z);
  if (contacts.length === 2) {
    const dx = contacts[1].x - contacts[0].x, dz = contacts[1].z - contacts[0].z;
    const beam = add('Support beam', new THREE.BoxGeometry(Math.hypot(dx, dz) + .046, .035, .045), frame, centre.x, beamY, centre.z);
    beam.rotation.y = -Math.atan2(dz, dx);
  }
  for (const point of contacts) {
    const padRadius = THREE.MathUtils.clamp(width * .017, .012, .024);
    const top = point.y - padRadius;
    const height = top - beamY;
    if (height > 0) add('Support pin', cylinder(padRadius * .67, padRadius * .81, height), steel, point.x, beamY + height / 2, point.z);
    // This small rounded cap touches the first actual triangle hit from below.
    add('Contact pad', new THREE.SphereGeometry(padRadius, 16, 10), rubber, point.x, top, point.z);
  }
  return stand;
}

export function disposeWeaponStand(stand) {
  if (!stand) return;
  stand.removeFromParent();
  const materials = new Set();
  stand.traverse(part => {
    if (!part.isMesh) return;
    part.geometry.dispose();
    materials.add(part.material);
  });
  for (const material of materials) material.dispose();
  stand.clear();
}
