import * as THREE from 'three';
import {createWeaponProfile, disposeWeaponProfile} from './weapon-profile.js';
import {createWeaponStand, disposeWeaponStand} from './weapon-stand.js';

function corners(box) {
  const points = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) points.push(new THREE.Vector3(x, y, z));
  return points;
}

export function createAssemblyStage(renderer, scene, camera, controls, floor) {
  const turntable = new THREE.Group(), marineSeat = new THREE.Group();
  turntable.name = 'Armour assembly turntable';
  turntable.add(marineSeat);
  scene.add(turntable);
  const nativeRadius = floor.geometry.parameters.radius;
  const originalMaxDistance = controls.maxDistance;
  const edge = new THREE.Mesh(
    new THREE.CylinderGeometry(nativeRadius, nativeRadius - 0.045, 0.075, 80, 1, true),
    new THREE.MeshStandardMaterial({color:0x293541, metalness:0.48, roughness:0.63})
  );
  edge.position.y = floor.position.y - 0.0375;
  edge.visible = false;
  scene.add(edge);
  let assembly = true, isolated = false, width = 1, height = 1;
  let rack = null, stand = null, weapon = null, marineX = 0, radius = nativeRadius;
  const frameBox = new THREE.Box3();
  const displayed = () => Boolean(rack && assembly && !isolated);
  let marineView = null;

  function updateView(wasDisplayed) {
    if (wasDisplayed === displayed()) return;
    if (displayed()) {
      const initialized = camera.position.lengthSq() > 0.01;
      marineView = {
        target: initialized ? controls.target.clone() : new THREE.Vector3(0,1.35,0),
        distance: initialized ? camera.position.distanceTo(controls.target) : Math.hypot(3.2,1.2,6.4)
      };
    } else if (marineView) {
      const direction = camera.position.clone().sub(controls.target).normalize();
      controls.maxDistance = originalMaxDistance;
      controls.target.copy(marineView.target);
      camera.position.copy(controls.target).addScaledVector(direction, marineView.distance);
      controls.update();
      marineView = null;
    }
  }

  function place() {
    const show = displayed();
    marineSeat.position.x = show ? marineX : 0;
    if (rack) rack.visible = show;
    floor.scale.setScalar(show ? radius / nativeRadius : 1);
    edge.scale.set(floor.scale.x, 1, floor.scale.x);
    edge.visible = show;
    turntable.updateMatrixWorld(true);
  }

  function setModel(marine, getBodyBox) {
    const previous = weapon?.userData.weaponId;
    const wasDisplayed = displayed();
    disposeWeaponStand(stand);
    disposeWeaponProfile(weapon);
    rack?.removeFromParent();
    rack = stand = null;
    // The model is still at the calibrated scene origin, before the display layout.
    weapon = createWeaponProfile(marine);
    if (weapon) {
      const bodyBox = getBodyBox();
      const bodyHeight = bodyBox.max.y - bodyBox.min.y;
      rack = new THREE.Group();
      rack.name = 'Weapon rack';
      const displaySpan = Math.max(weapon.userData.worldSpan, bodyHeight * 0.31);
      weapon.scale.setScalar(displaySpan);
      weapon.position.y = bodyHeight * 0.68 - floor.position.y;
      rack.add(weapon);
      stand = createWeaponStand(weapon);
      if (stand) rack.add(stand);
      // Keep the broad side visible from both Front and the slightly angled Fit view.
      rack.rotation.y = 0.16;
      rack.position.set(0, floor.position.y, 0.15);
      const rackBox = new THREE.Box3().setFromObject(rack, true);
      const gap = bodyHeight * 0.16;
      const total = rackBox.max.x - rackBox.min.x + gap + bodyBox.max.x - bodyBox.min.x;
      rack.position.x = -total / 2 - rackBox.min.x;
      marineX = total / 2 - bodyBox.max.x;
      rackBox.translate(new THREE.Vector3(rack.position.x, 0, 0));
      const figure = bodyBox.clone().translate(new THREE.Vector3(marineX, 0, 0));
      frameBox.copy(figure).union(rackBox);
      const farthest = Math.max(...corners(frameBox).map(p => Math.hypot(p.x, p.z)));
      radius = Math.max(nativeRadius * 0.73, farthest + 0.18);
      turntable.add(rack);
    }
    marineSeat.add(marine);
    place();
    updateView(wasDisplayed);
    return previous !== weapon?.userData.weaponId;
  }

  // Frame the real shared stage from the current or requested direction.
  function frame(direction = camera.position.clone().sub(controls.target)) {
    if (!displayed()) return false;
    turntable.updateMatrixWorld(true);
    const points = corners(frameBox).map(p => p.applyMatrix4(turntable.matrixWorld));
    const target = frameBox.getCenter(new THREE.Vector3()).applyMatrix4(turntable.matrixWorld);
    target.y *= 0.91;
    for (let i = 0; i < 32; i++) {
      const angle = i * Math.PI / 16;
      points.push(new THREE.Vector3(radius * Math.cos(angle), edge.position.y - 0.0375, radius * Math.sin(angle)));
    }
    const forward = direction.clone().normalize();
    const right = camera.up.clone().cross(forward).normalize();
    const up = forward.clone().cross(right);
    const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    let distance = 0;
    for (const point of points) {
      const relative = point.sub(target);
      const halfHeight = Math.max(Math.abs(relative.dot(up)), Math.abs(relative.dot(right)) / camera.aspect);
      distance = Math.max(distance, relative.dot(forward) + halfHeight * 1.15 / tangent);
    }
    controls.target.copy(target);
    controls.maxDistance = Math.max(originalMaxDistance, distance * 1.05);
    camera.position.copy(target).addScaledVector(forward, distance);
    controls.update();
    return true;
  }

  function setMode(isAssembly, isIsolated) {
    if (assembly === isAssembly && isolated === isIsolated) return;
    const old = displayed();
    assembly = isAssembly;
    isolated = isIsolated;
    place();
    updateView(old);
    if (!old && displayed()) frame();
  }

  function resize(w, h) {
    width = Math.max(1, Math.round(w));
    height = Math.max(1, Math.round(h));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    frame();
  }

  function rotate(angle) { turntable.rotation.y += angle; }
  function faceFront() { turntable.rotation.y = 0; }
  function render(marine) {
    if (rack) rack.visible = displayed() && Boolean(marine?.visible);
    renderer.render(scene, camera);
  }

  // Only the optional inspector requests per-vertex screen measurements.
  function screenBounds(group) {
    if (!group) return null;
    const box = new THREE.Box2(), point = new THREE.Vector3();
    const pixel = new THREE.Vector2();
    group.traverse(mesh => {
      if (!mesh.isMesh) return;
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        point.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).project(camera);
        box.expandByPoint(pixel.set((point.x + 1) * width / 2, (1 - point.y) * height / 2));
      }
    });
    return {x:box.min.x, y:box.min.y, width:box.max.x-box.min.x, height:box.max.y-box.min.y};
  }

  function inspect() {
    const show = displayed();
    turntable.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const foot = stand?.getObjectByName('Foot')?.getWorldPosition(new THREE.Vector3());
    if (foot) foot.y = floor.position.y;
    return {mode:assembly?'assembly':'motion', visible:show, bounds:show?screenBounds(weapon):null,
      rackBounds:show?screenBounds(stand):null, baseRadius:floor.scale.x*nativeRadius, baseY:floor.position.y,
      weaponWorldCenter:show?weapon.getWorldPosition(new THREE.Vector3()).toArray():null,
      standFoot:show&&foot?foot.toArray():null, marineViewport:{x:0,y:0,width,height}};
  }

  return {setModel, setMode, resize, frame, rotate, faceFront, render, inspect};
}
