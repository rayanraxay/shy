import assert from 'node:assert/strict';
import test from 'node:test';
import { namedScreenControl, observedControl } from '../app/server/buadive.ts';

test('BUA Dive points only at a unique, named, unprotected control', () => {
  const label = namedScreenControl('Where is the "Increment Counter" button?');
  const window = 'WIN: "Fixture" (fixture.exe) [0,0..800,600]';
  const button = 'e2 btn "Increment Counter" *FOCUS* @(228,172) [inv]';
  assert.equal(label, 'Increment Counter');
  assert.equal(namedScreenControl('Increment Counter button kahan hai?'), label);
  assert.deepEqual(observedControl(`${window}\n${button}`, label), { label, x: 228, y: 172 });
  assert.equal(observedControl(`${window}\n${button}\ne3 btn "Increment Counter" @(228,202) [inv]`, label), undefined);
  assert.equal(observedControl(`${window}\ne2 edit "Increment Counter" val="[PROTECTED]" @(228,172)`, label), undefined);
  assert.equal(observedControl(`WIN: [EXCLUDED PRIVACY APP]\n${button}`, label), undefined);
  assert.equal(namedScreenControl('Click the Increment Counter button'), undefined);
});
