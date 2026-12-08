import test from 'node:test';
import assert from 'node:assert/strict';
import release from '../shared/release-policy.cjs';

test('the 0.6 series can be built locally', () => {
  for (const version of ['0.6.0', '0.6.1', '0.6.99'])
    assert.equal(release.assertIterationVersion(version), version);
  for (const version of ['0.4.6', '0.5.1', '1.0.0', '0.6', '0.6.0-beta', null])
    assert.throws(() => release.assertIterationVersion(version), /user-approved version policy/);
});

test('publication is limited to the approved 0.6.1 release', () => {
  assert.equal(release.assertApprovedPublicationVersion('0.6.1'), '0.6.1');
  for (const version of ['0.6.0', '0.6.2'])
    assert.throws(() => release.assertApprovedPublicationVersion(version), /explicit user release command/);
});
