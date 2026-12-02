// What the review badge says about a row, and how changes made in Drive fold
// together until somebody looks. Pure logic: no server, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  arrivedFromDrive, awaitingReview, markReviewed, noteDriveChange, reviewReason,
} from '../src/services/review.js';

const AT = '2026-12-02T10:00:00.000Z';
const tagged = () => ({ name: 'Raag', tags: ['Album'] });

test('a row nobody has touched in Drive is not waiting', () => {
  const row = tagged();
  assert.equal(awaitingReview(row), false);
  assert.equal(reviewReason(row), null);
});

test('a row adopted from Drive is New until reviewed', () => {
  const row = { ...tagged(), ...arrivedFromDrive() };
  assert.equal(reviewReason(row), 'NEW');
  assert.equal(markReviewed(row, 'u1', AT), true);
  assert.equal(reviewReason(row), null);
  assert.equal(row.reviewedBy, 'u1');
});

test('a change to a New row is recorded too, and the badge says what changed', () => {
  const row = { ...tagged(), ...arrivedFromDrive() };
  assert.equal(noteDriveChange(row, { kind: 'MOVED', from: 'Albums', to: 'Reels' }, AT), true);
  assert.equal(reviewReason(row), 'CHANGED', 'a move says more than "new"');
  assert.equal(markReviewed(row, 'u1', AT), true);
  assert.equal(reviewReason(row), null, 'one review clears both');
  assert.ok(row.reviewedAt);
});

test('a change to a reviewed row asks for another look', () => {
  const row = tagged();
  assert.equal(noteDriveChange(row, { kind: 'MOVED', from: 'Albums', to: 'Reels' }, AT), true);
  assert.equal(reviewReason(row), 'CHANGED');
  assert.deepEqual(row.driveChanges, [{ kind: 'MOVED', from: 'Albums', to: 'Reels', at: AT }]);
});

test('a second change of the same kind keeps where it started', () => {
  const row = tagged();
  noteDriveChange(row, { kind: 'MOVED', from: 'Albums', to: 'Reels' }, AT);
  noteDriveChange(row, { kind: 'MOVED', from: 'Reels', to: 'Promos' }, AT);
  assert.deepEqual(row.driveChanges.map((c) => [c.kind, c.from, c.to]), [['MOVED', 'Albums', 'Promos']]);
});

test('a change undone in Drive is dropped', () => {
  const row = tagged();
  noteDriveChange(row, { kind: 'RENAMED', from: 'a.wav', to: 'b.wav' }, AT);
  noteDriveChange(row, { kind: 'MOVED', from: 'Albums', to: 'Reels' }, AT);
  noteDriveChange(row, { kind: 'RENAMED', from: 'b.wav', to: 'a.wav' }, AT);
  assert.deepEqual(row.driveChanges.map((c) => c.kind), ['MOVED']);
  noteDriveChange(row, { kind: 'MOVED', from: 'Reels', to: 'Albums' }, AT);
  assert.equal(awaitingReview(row), false);
});

test('new contents always ask for a look, even at the same size', () => {
  const row = tagged();
  assert.equal(noteDriveChange(row, { kind: 'CONTENT', from: 100, to: 100 }, AT), true);
  assert.equal(reviewReason(row), 'CHANGED');
});

test('an unknown kind of change is ignored', () => {
  const row = tagged();
  assert.equal(noteDriveChange(row, { kind: 'SHARED', from: null, to: null }, AT), false);
  assert.equal(noteDriveChange(null, { kind: 'MOVED' }, AT), false);
});

test('reviewing clears the changes and remembers who looked', () => {
  const row = tagged();
  noteDriveChange(row, { kind: 'CONTENT', from: 1, to: 2 }, AT);
  assert.equal(markReviewed(row, 'u2', AT), true);
  assert.deepEqual(row.driveChanges, []);
  assert.equal(row.changesReviewedBy, 'u2');
  assert.equal(markReviewed(row, 'u2', AT), false, 'nothing left to review');
});

test('a long run of changes is capped', () => {
  const row = tagged();
  for (const kind of ['MOVED', 'RENAMED', 'CONTENT', 'RESTORED']) {
    for (let i = 0; i < 5; i += 1) noteDriveChange(row, { kind, from: `x${i}`, to: `y${i}` }, AT);
  }
  assert.ok(row.driveChanges.length <= 8);
  assert.equal(new Set(row.driveChanges.map((c) => c.kind)).size, row.driveChanges.length, 'one entry per kind');
});
