import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolveMotionBinding, resolveEquippedMotionData, motionPreviewChannels} from '../shared/motion-policy.mjs';

const config = JSON.parse(fs.readFileSync(new URL('../shared/motion-bindings.json', import.meta.url)));
const frame = 'PVE_PVP_TANK';
const pistol = 'loyalist-hgun_bolt_pistol';
const armed = shieldOnArm => resolveMotionBinding(config, frame, 'walk', 'armed', pistol, {shieldOnArm});
const identity = [0, 0, 0, 1], quarterTurn = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
function cycle(clip, frames) {
  const times = Array.from({length: frames}, (_, i) => i / 30);
  return {clip, frameCount: frames, times, fps: 30, duration: times.at(-1), channels: [
    {name: 'HANDL', positions: times.map(() => [0, 0, 0]), rotations: times.map(() => identity)},
    {name: 'Gun_pose', positions: times.map(() => [0, 0, 0]), rotations: times.map(() => identity)},
  ]};
}
function packet() {
  return {...cycle('rifle', 5), firearmCarryRevision: config.firearmCarry.revision,
    firearmGaits: {pistol: cycle('one-handed', 4), shield: cycle('shield', 3)},
    firearmGrips: {[pistol]: {profile: 'pistol', poseKey: 'single', shieldPoseKey: 'shielded'}},
    firearmHolds: {
      single: {sourceEntry: 'native-pistol', joints: {HANDL: {rotation: quarterTurn}}},
      shielded: {sourceEntry: 'native-shield', joints: {HANDL: {rotations: [identity, quarterTurn, identity]},
        Gun_pose: {rotation: identity, positions: [[0,0,0], [.01,0,0], [0,0,0]]}}},
    }};
}

test('firearms require a same-faction ID from the prepared catalogue and preserve pose-only builds', () => {
  assert.equal(armed(false).firearm, pistol);
  for (const id of ['chaos-hgun_bolt_pistol', 'loyalist-unknown'])
    assert.throws(() => resolveMotionBinding(config, frame, 'walk', 'armed', id), /faction|catalogue/);
  assert.equal(resolveMotionBinding(config, frame, 'walk', 'armed').firearm, undefined);
  const original = cycle('original', 2);
  assert.equal(resolveEquippedMotionData(original, {}), original);
});

test('the selected weapon supplies its native timebase, dense finger tracks and no sibling profiles', () => {
  const binding = armed(false), source = packet(), data = resolveEquippedMotionData(source, binding);
  assert.equal(data.firearmGait, 'pistol');
  assert.equal(data.frameCount, 4); assert.deepEqual(data.times, source.firearmGaits.pistol.times);
  assert.equal(data.firearmHold, 'native-pistol');
  assert.deepEqual(data.channels[0].rotations, Array(4).fill(quarterTurn));
  for (const field of ['firearmGrips', 'firearmGaits', 'firearmHolds']) assert.equal(field in data, false);
  assert.equal(resolveEquippedMotionData(data, binding), data);
  assert.deepEqual(motionPreviewChannels(source, binding), motionPreviewChannels(data, binding));
  assert.throws(() => resolveEquippedMotionData(data, armed(true)), /does not match/);
});

test('a shield on the arm selects the authored shield cycle, with independently sampled arm and gun', () => {
  const source = packet(), binding = armed(true), data = resolveEquippedMotionData(source, binding);
  assert.equal(data.firearmGait, 'shield'); assert.equal(data.shieldOnArm, true);
  assert.equal(data.frameCount, 3); assert.deepEqual(data.times, source.firearmGaits.shield.times);
  assert.equal(data.firearmHold, 'native-shield');
  assert.deepEqual(data.channels[0].rotations, [identity, quarterTurn, identity]);
  assert.deepEqual(data.channels[1].positions[1], [.01, 0, 0]);
  source.firearmHolds.shielded.joints.HANDL.rotations.pop();
  assert.throws(() => resolveEquippedMotionData(source, binding), /rotations/);
});
