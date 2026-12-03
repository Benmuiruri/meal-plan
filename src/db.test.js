// Data-layer tests, run against fake Supabase clients. Run with: npm test

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { db, isServerRejection } from './db.js';
import {
  fakeWeeksClient, fakeRetryClient, SKEW, withInstantTimers, fakeStorageClient, fakeWeeksReader,
  fakeMealsTable, fakeLibraryClient, fakeDeleteTable, fakeStaplesTable,
} from './test-fakes.js';

test('a PGRST303 rejection is retried once after a skew-sized delay, then succeeds', async () => {
  const rows = [{ id: 's1' }, { id: 's2' }];
  db.client = fakeRetryClient([SKEW], rows);
  let result;
  const delays = await withInstantTimers(async () => { result = await db.seedStaples('u1'); });
  assert.equal(result, rows);                  // second attempt's data came back
  assert.equal(db.client.counter.attempts, 2);
  assert.equal(delays.length, 1, 'exactly one retry delay');
  assert.ok(delays[0] >= 1000, `the delay must outlive the ~1s skew (got ${delays[0]}ms)`);
});

test('a second PGRST303 failure surfaces instead of retrying forever', async () => {
  db.client = fakeRetryClient([SKEW, SKEW]);
  await withInstantTimers(async () => {
    await assert.rejects(db.seedStaples('u1'), (err) => err.code === 'PGRST303');
  });
  assert.equal(db.client.counter.attempts, 2); // one retry, then give up
});

test('non-skew errors propagate immediately without a retry', async () => {
  // real taxonomy: an expired JWT is ALSO PGRST303 — only the message
  // separates it from skew, so it must take the no-retry path
  db.client = fakeRetryClient([{ code: 'PGRST303', message: 'JWT expired' }]);
  const delays = await withInstantTimers(async () => {
    await assert.rejects(db.seedStaples('u1'), (err) => err.message === 'JWT expired');
  });
  assert.equal(db.client.counter.attempts, 1);
  assert.equal(delays.length, 0, 'no delay may be scheduled for an expired token');

  db.client = fakeRetryClient([{ code: '42501', message: 'permission denied for table staples' }]);
  const delays2 = await withInstantTimers(async () => {
    await assert.rejects(db.seedStaples('u1'), (err) => err.code === '42501');
  });
  assert.equal(db.client.counter.attempts, 1);
  assert.equal(delays2.length, 0, 'no delay may be scheduled for a non-JWT error');
});

test('uploadMealImage stores a jpeg in meal-images and returns its public url', async () => {
  db.client = fakeStorageClient();
  const blob = { size: 42000 };
  const url = await db.uploadMealImage(blob);
  const [up] = db.client.uploads;
  assert.equal(db.client.uploads.length, 1);
  assert.equal(up.bucket, 'meal-images');
  assert.match(up.path, /^[0-9a-f-]{36}\.jpg$/, 'object name is a uuid, never the user filename');
  assert.equal(up.blob, blob);
  assert.equal(up.opts.contentType, 'image/jpeg');
  assert.equal(url, `https://x.supabase.co/storage/v1/object/public/meal-images/${up.path}`);
});

test('a public url from uploadMealImage round-trips through removeMealImage to the same object', async () => {
  db.client = fakeStorageClient();
  const url = await db.uploadMealImage({});
  await db.removeMealImage(url);
  assert.equal(db.client.removed.length, 1);
  assert.deepEqual(db.client.removed[0].paths, [db.client.uploads[0].path]);
});

test('removeMealImage refuses a url it cannot parse instead of silently doing nothing', async () => {
  db.client = fakeStorageClient();
  await assert.rejects(db.removeMealImage('https://elsewhere.example/foo.jpg'), /not a meal-images/);
  assert.equal(db.client.removed.length, 0);
});

// only a PostgREST-shaped code proves the server answered — postgrest-js
// forwards transport errors' own codes, so truthy is not enough

test('isServerRejection accepts only PostgREST-shaped codes', () => {
  assert.equal(isServerRejection({ code: 'PGRST301' }), true);
  assert.equal(isServerRejection({ code: '23505' }), true);      // SQLSTATE from a constraint
  assert.equal(isServerRejection({ code: '42501' }), true);      // SQLSTATE from RLS
  // forwarded transport codes, all unknowns — the row may have been written:
  assert.equal(isServerRejection({ code: '', message: 'TypeError: Failed to fetch' }), false);
  assert.equal(isServerRejection({ code: '20', message: 'AbortError: signal is aborted' }), false);
  assert.equal(isServerRejection({ code: 20 }), false, 'a non-string code is never a PostgREST answer');
  assert.equal(isServerRejection(new TypeError('Failed to fetch')), false);
  assert.equal(isServerRejection(undefined), false);
});

test('uploadMealImage generates a fresh path per call — a retried upload cannot collide', async () => {
  db.client = fakeStorageClient();
  await db.uploadMealImage({});
  await db.uploadMealImage({});
  const [a, b] = db.client.uploads;
  assert.notEqual(a.path, b.path);
});

test('uploadMealImage surfaces storage failures', async () => {
  db.client = fakeStorageClient({ failWith: { message: 'Payload too large' } });
  await assert.rejects(db.uploadMealImage({}), (err) => err.message === 'Payload too large');
});

test('removeMealImage deletes the object named by its public url', async () => {
  const removed = [];
  db.client = { storage: { from: (bucket) => ({
    remove: async (paths) => { removed.push({ bucket, paths }); return { data: null, error: null }; },
  }) } };
  await db.removeMealImage('https://x.supabase.co/storage/v1/object/public/meal-images/abc-123.jpg');
  assert.deepEqual(removed, [{ bucket: 'meal-images', paths: ['abc-123.jpg'] }]);
});

test('loadActiveWeek resumes the newest draft no matter how stale', async () => {
  const draft = { id: 'w9', status: 'draft', week_start: '2026-06-01' };
  db.client = fakeWeeksReader({ draft });
  assert.equal(await db.loadActiveWeek('u1', '2026-08-03'), draft);
  assert.equal(db.client.inserts.length, 0, 'an old draft is resumed, never replaced');
  // "the newest draft" is a query shape, not an accident of the fake
  assert.deepEqual(db.client.filters, [['eq', 'status', 'draft'], ['order', 'week_start', false], ['limit', 1]]);
});

test('loadActiveWeek resumes a draft repointed BEHIND a saved week — the newest row is not the draft', async () => {
  const draft = { id: 'w9', status: 'draft', week_start: '2026-08-03' };
  db.client = fakeWeeksReader({ draft, latest: { id: 'w1', status: 'saved', week_start: '2026-08-10' } });
  assert.equal(await db.loadActiveWeek('u1', '2026-08-10'), draft,
    'a draft older than a saved week must not be stranded by a newest-row query');
  assert.equal(db.client.inserts.length, 0, 'no replacement draft is minted over it');
});

test('loadActiveWeek after a mid-week save starts the following Monday', async () => {
  db.client = fakeWeeksReader({ latest: { id: 'w1', status: 'saved', week_start: '2026-08-03' } });
  const week = await db.loadActiveWeek('u1', '2026-08-03');
  assert.deepEqual(db.client.inserts, [{ user_id: 'u1', week_start: '2026-08-10' }]);
  assert.equal(week.id, 'new-week');
});

test('loadActiveWeek after a stale save jumps to the current Monday', async () => {
  db.client = fakeWeeksReader({ latest: { id: 'w1', status: 'saved', week_start: '2026-07-06' } });
  await db.loadActiveWeek('u1', '2026-08-03');
  assert.deepEqual(db.client.inserts, [{ user_id: 'u1', week_start: '2026-08-03' }]);
});

test('loadActiveWeek with no weeks at all starts the current Monday', async () => {
  db.client = fakeWeeksReader({ latest: null });
  await db.loadActiveWeek('u1', '2026-08-03');
  assert.deepEqual(db.client.inserts, [{ user_id: 'u1', week_start: '2026-08-03' }]);
});

test('markWeekSaved flips exactly the status, and flags a vanished row as a known condition', async () => {
  db.client = fakeWeeksClient();
  await db.markWeekSaved('w1');
  assert.deepEqual(db.client.ops('update')[0].payload, { status: 'saved' });

  db.client = fakeWeeksClient({ matchedRows: [] });
  await assert.rejects(db.markWeekSaved('w1'), (err) => err.weekRowGone === true);
});

test('listSavedWeeks asks for saved rows newest first', async () => {
  const rows = [{ id: 'a', week_start: '2026-08-03' }];
  db.client = fakeWeeksReader({ saved: rows });
  assert.equal(await db.listSavedWeeks(), rows);
  assert.deepEqual(db.client.filters, [['eq', 'status', 'saved'], ['order', 'week_start', false]]);
});

test('updateMeal writes exactly the given fields to the named meal and returns its row', async () => {
  db.client = fakeMealsTable({ rows: [{ id: 'm1', name: 'New name' }] });
  const row = await db.updateMeal('m1', { name: 'New name' });
  assert.deepEqual(db.client.updates[0].payload, { name: 'New name' });
  assert.deepEqual(db.client.updates[0].filters, [['id', 'm1']]);
  assert.equal(row.name, 'New name');
});

test('updateMeal reports a vanished meal in plain words, not a PostgREST shrug', async () => {
  db.client = fakeMealsTable({ rows: [] });
  await assert.rejects(db.updateMeal('m1', { archived: true }), /no longer exists/);
});

test('updateMeal surfaces server rejections', async () => {
  db.client = fakeMealsTable({ failWith: { code: '42501', message: 'RLS says no' } });
  await assert.rejects(db.updateMeal('m1', { name: 'X' }), (err) => err.code === '42501');
});

test('loadLibrary returns archived meals too — history needs their names', async () => {
  const meals = [{ id: 'm1', archived: false }, { id: 'm2', archived: true }];
  db.client = fakeLibraryClient({ meals, staples: [{ id: 's1' }] });
  const lib = await db.loadLibrary();
  assert.deepEqual(lib.meals, meals);
  assert.deepEqual(db.client.tables.meals.filters, [['order', 'created_at', undefined]],
    'no archived filter in the query — hiding is the pick grid’s job');
});

test('deleteWeek deletes exactly the named week and tolerates one already gone', async () => {
  db.client = fakeDeleteTable();
  await db.deleteWeek('w7');
  assert.equal(db.client.deletes[0].table, 'weeks');
  assert.deepEqual(db.client.deletes[0].filters, [['id', 'w7']]);
  // PostgREST answers zero matched rows with no error — the re-run a skew
  // retry performs must land here as success, not an exception
  await db.deleteWeek('w7');
  assert.equal(db.client.deletes.length, 2);
});

test('deleteWeek surfaces server rejections', async () => {
  db.client = fakeDeleteTable({ failWith: { code: '42501', message: 'RLS says no' } });
  await assert.rejects(db.deleteWeek('w7'), (err) => err.code === '42501');
});

test('addStaple inserts the name at the given place with no starting price, and returns the row', async () => {
  db.client = fakeStaplesTable();
  const row = await db.addStaple('u1', { name: 'Milk', sort_order: 10 });
  assert.deepEqual(db.client.inserts,
    [{ table: 'staples', payload: { user_id: 'u1', name: 'Milk', sort_order: 10 } }],
    'the typed price is this week’s, never the staple’s starting price');
  assert.equal(row.id, 's9');
});

test('addStaple surfaces server rejections', async () => {
  db.client = fakeStaplesTable({ failWith: { code: '42501', message: 'RLS says no' } });
  await assert.rejects(db.addStaple('u1', { name: 'Milk', sort_order: 10 }), (err) => err.code === '42501');
});

test('deleteStaple deletes exactly the named staple and tolerates one already gone', async () => {
  db.client = fakeDeleteTable();
  await db.deleteStaple('s3');
  assert.equal(db.client.deletes[0].table, 'staples');
  assert.deepEqual(db.client.deletes[0].filters, [['id', 's3']]);
  await db.deleteStaple('s3'); // the skew retry's re-run finds nothing — success, not a throw
  assert.equal(db.client.deletes.length, 2);
});

test('deleteStaple surfaces server rejections', async () => {
  db.client = fakeDeleteTable({ failWith: { code: '42501', message: 'RLS says no' } });
  await assert.rejects(db.deleteStaple('s3'), (err) => err.code === '42501');
});
