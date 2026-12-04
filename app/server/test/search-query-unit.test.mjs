// Reading a search: plain words, and the operators that ask for several
// things at once — "and" + , & for all of them, "or" | for any, quotes for an
// exact phrase. Pure logic; nothing boots.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.GCLOUD_SKIP_DOTENV = '1';
process.env.JWT_SECRET ??= 'search-query-unit-test-key-material-long-enough';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/search-query-unit-never-connected';

const { parseQuery, clauseMatches, groupsMatch, describeQuery } = await import('../src/services/search-query.js');

const read = (q) => parseQuery(q).groups.map((g) => g.map((c) => (c.exact ? `"${c.text}"` : c.text)));

describe('reading a search', () => {
  test('plain words are not an operator search', () => {
    const p = parseQuery('Dil Se Reels');
    assert.equal(p.boolean, false);
    assert.deepEqual(p.terms, ['dil', 'se', 'reels']);
    assert.equal(describeQuery(p), null);
  });

  test('and, +, comma and & all mean "all of these"', () => {
    for (const q of ['Raju Singh and Sonu Nigam', 'raju singh + sonu nigam', 'raju singh,sonu nigam', 'raju singh & sonu nigam', 'RAJU SINGH AND SONU NIGAM']) {
      assert.deepEqual(read(q), [['raju singh', 'sonu nigam']], q);
      assert.equal(parseQuery(q).boolean, true, q);
    }
  });

  test('three parts: two artists at an event', () => {
    assert.deepEqual(read('Raju Singh + Sonu Nigam + event'), [['raju singh', 'sonu nigam', 'event']]);
  });

  test('or and | mean "any of these", and "and" is read first', () => {
    assert.deepEqual(read('raju singh | sonu nigam'), [['raju singh'], ['sonu nigam']]);
    assert.deepEqual(read('raju singh or sonu nigam'), [['raju singh'], ['sonu nigam']]);
    assert.deepEqual(read('raju singh + reel or teaser'), [['raju singh', 'reel'], ['teaser']]);
  });

  test('a quoted phrase is one exact part, operators inside it included', () => {
    assert.deepEqual(read('"rock and roll"'), [['"rock and roll"']]);
    assert.deepEqual(read('"rock and roll" + live'), [['"rock and roll"', 'live']]);
    assert.equal(parseQuery('"dil se"').boolean, true);
  });

  test('words that only contain an operator are words', () => {
    assert.deepEqual(read('band + orchestra'), [['band', 'orchestra']]);
    assert.equal(parseQuery('android oracle').boolean, false);
  });

  test('a half-typed operator at either end is ignored', () => {
    assert.deepEqual(read('raju singh +'), [['raju singh']]);
    assert.deepEqual(read('and raju'), [['raju']]);
    assert.deepEqual(read('raju ||| sonu'), [['raju'], ['sonu']]);
  });

  test('the words to rank by are every word, once', () => {
    assert.deepEqual(parseQuery('raju singh + singh | sonu').terms, ['raju', 'singh', 'sonu']);
  });
});

describe('matching', () => {
  const hay = 'launch teaser.mp4\nraju singh sonu nigam\nnmacc launch event';
  test('a part matches as a phrase, or by every one of its words', () => {
    assert.equal(clauseMatches(hay, { text: 'raju singh', exact: false }), true);
    assert.equal(clauseMatches(hay, { text: 'nigam raju', exact: false }), true);
    assert.equal(clauseMatches(hay, { text: 'nigam raju', exact: true }), false);
    assert.equal(clauseMatches(hay, { text: 'shreya', exact: false }), false);
  });
  test('any one group, every part of it', () => {
    assert.equal(groupsMatch(hay, parseQuery('raju singh + sonu nigam + event').groups), true);
    assert.equal(groupsMatch(hay, parseQuery('raju singh + shreya').groups), false);
    assert.equal(groupsMatch(hay, parseQuery('raju singh + shreya | teaser').groups), true);
  });
});
