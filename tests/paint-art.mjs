import assert from 'node:assert/strict';
import test from 'node:test';
import { newPaintArtwork, planPaintArtwork, simpleDuckArtwork, validatePaintPlan } from '../app/server/paint-art.ts';

test('new Paint illustrations use a closed data-only plan without taking over existing canvas edits', async () => {
  assert.equal(newPaintArtwork('Draw a duck in Paint'), true);
  assert.equal(newPaintArtwork('Draw a duck in the currently open Paint canvas'), false);
  assert.equal(newPaintArtwork('Draw a duck using the Pencil tool'), false);
  assert.equal(newPaintArtwork('Draw a duck with pencil in Paint'), false);
  assert.equal(newPaintArtwork('Draw a duck. Do not create a new document.'), false);
  const ellipse = { kind: 'ellipse', x: 5, y: 15, w: 200, h: 100, fill: '#ffd700' };
  const plan = await planPaintArtwork('Paint a yellow duck', new AbortController().signal, async request => {
    assert.equal(request.json, true);
    assert.equal(request.messages[0].content, 'Paint a yellow duck');
    return { text: JSON.stringify({ shapes: [{ ...ellipse, command: 'ignored' }] }) };
  });
  assert.deepEqual(plan, [{ ...ellipse, stroke: undefined, width: 3 }]);
  assert.equal(validatePaintPlan(`${JSON.stringify({ shapes: [ellipse] })}</h1>`).length, 1);
  assert.throws(() => validatePaintPlan(JSON.stringify({ shapes: [{ ...ellipse, x: 999 }] })), /outside the page/);
  assert.throws(() => validatePaintPlan(JSON.stringify({ shapes: [{ ...ellipse, fill: 'red; command' }] })), /no color/);
  assert.ok(simpleDuckArtwork('Draw a yellow duck with an orange beak in MS Paint').length > 8);
  assert.equal(simpleDuckArtwork('Draw a yellow duck with a top hat in Paint'), undefined);
});
