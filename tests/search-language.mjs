import assert from 'node:assert/strict';
import test from 'node:test';
import { needsEnglishSearch, searchQuery } from '../app/server/web-search.ts';

test('Urdu and Hindi search requests preserve English terms and identify terms to translate', () => {
  for (const request of [
    'solar panels کے بارے میں سرچ کرو',
    'solar panels के बारे में सर्च करो',
    'solar panels ke baare mein search karo',
  ]) {
    assert.equal(searchQuery(request), 'solar panels');
    assert.equal(needsEnglishSearch(searchQuery(request), request), false);
  }
  for (const request of ['لاہور کا موسم تلاش کرو', 'दिल्ली का मौसम खोजो', 'Lahore ka mausam search karo']) {
    assert.ok(searchQuery(request));
    assert.equal(needsEnglishSearch(searchQuery(request), request), true);
  }
  assert.equal(needsEnglishSearch('“لاہور”', 'Search for “لاہور”'), false);
  const explicit = 'Search in Hindi for दिल्ली';
  assert.equal(searchQuery(explicit), 'दिल्ली');
  assert.equal(needsEnglishSearch(searchQuery(explicit), explicit), false);
});
