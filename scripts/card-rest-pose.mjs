import {Matrix4, Vector3} from '../app/web/vendor/three.module.js';

// Forge fits constructor parts by matching rest joints. A donor-only helper
// keeps its original local pose under its nearest mapped ancestor.
export function cardJointTransforms(donor, target, skin) {
  return skin.joints.map(joint => {
    for (let bone = joint; bone !== undefined; bone = donor.parents.get(bone)) {
      const name = donor.doc.nodes[bone].name;
      const match = target.jointsByName.get(name);
      if (match !== undefined) {
        return target.upright.clone().multiply(target.world(match)).multiply(donor.world(bone).clone().invert());
      }
    }
    return target.upright.clone();
  });
}

// Inputs are world-space positions/normals of the donor, before any up-axis conversion.
export function poseCardVertices(position, normal, influences, palette) {
  const point = new Vector3(), direction = new Vector3(), blended = new Matrix4();
  for (let offset = 0, row = 0; offset < position.length; offset += 3, row++) {
    const matrix = blended.elements;
    matrix.fill(0);
    let sum = 0;
    for (const {joints, weights} of influences) {
      for (let column = row * 4; column < row * 4 + 4; column++) {
        const weight = weights[column];
        if (!weight) continue;
        const bone = palette[joints[column]].elements;
        for (let k = 0; k < 16; k++) matrix[k] += weight * bone[k];
        sum += weight;
      }
    }
    if (!sum) throw Error('Missing joint weights on a mounted armour part.');
    // Affine transforms average via the homogeneous coordinate in applyMatrix4.
    point.fromArray(position, offset).applyMatrix4(blended).toArray(position, offset);
    direction.fromArray(normal, offset).transformDirection(blended).toArray(normal, offset);
  }
}
