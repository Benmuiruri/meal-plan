// The Summary screen's Save week button. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { state, settleConfirm } from './store.svelte.js';
import { saveWeek } from './summary.js';

const REJECTED = { code: '23514', message: 'check failed' }; // a coded answer: the server said no
const NO_ANSWER = { code: '', message: 'Failed to fetch' };  // no code: the write may have landed
const nextWeek = { id: 'w2', week_start: '2026-08-10', status: 'draft', picks: { mains: [], breakfasts: [] }, days: {}, groceries: [] };

beforeEach(() => {
  location.hash = '#/summary';
  state.phase = 'ready';
  state.route = 'summary';
  state.saveStatus = 'saved';
  state.loadingMsg = '';
  state.session = { user: { id: 'u1' } };
  state.week = { id: 'w1', week_start: '2026-08-03', status: 'draft', picks: { mains: [], breakfasts: [] }, days: {}, groceries: [] };
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
  vi.spyOn(db, 'markWeekSaved').mockResolvedValue();
  vi.spyOn(db, 'loadActiveWeek').mockResolvedValue(nextWeek);
});

afterEach(() => {
  settleConfirm(false); // no test leaves a question open
  vi.restoreAllMocks();
});

async function saveWeekAndAgree() {
  const done = saveWeek();
  settleConfirm(true);
  await done;
}

test('saveWeek asks first, and a no saves nothing', async () => {
  const done = saveWeek();
  assert.equal(state.confirm.title, 'Save this week?');
  settleConfirm(false);
  await done;
  assert.equal(db.markWeekSaved.mock.calls.length, 0);
  assert.equal(state.phase, 'ready');
});

test('saveWeek shows the loading screen while it runs, so nothing can be edited into the saved week', async () => {
  let release;
  db.markWeekSaved.mockReturnValue(new Promise((r) => { release = r; }));
  const done = saveWeek();
  settleConfirm(true);
  await vi.waitFor(() => assert.equal(db.markWeekSaved.mock.calls.length, 1));
  assert.equal(state.phase, 'loading');
  assert.equal(state.loadingMsg, 'Saving the week…');
  release();
  await done;
  assert.equal(state.loadingMsg, '');
});

test('a saved week starts the next one on the Choose meals screen', async () => {
  await saveWeekAndAgree();
  assert.equal(state.week.id, 'w2');
  assert.equal(state.phase, 'ready');
  assert.equal(state.route, 'pick');
  assert.equal(state.historyDetail, null);
  assert.equal(location.hash, '#/pick');
});

test('unsaved changes stop saveWeek: it stays on Summary and says the week was not saved', async () => {
  db.saveWeek.mockRejectedValue(NO_ANSWER);
  await saveWeekAndAgree();
  assert.equal(db.markWeekSaved.mock.calls.length, 0);
  assert.equal(state.phase, 'ready');
  assert.equal(state.route, 'summary');
  assert.equal(state.confirm.title, 'Not saved');
});

test('a week the server refuses stays on Summary and says why', async () => {
  db.markWeekSaved.mockRejectedValue(REJECTED);
  await saveWeekAndAgree();
  assert.equal(state.phase, 'ready');
  assert.equal(state.route, 'summary');
  assert.equal(state.confirm.title, 'Save failed');
  assert.match(state.confirm.body, /check failed/);
});

test('saveWeek with no answer from the server locks the app into a resync', async () => {
  db.markWeekSaved.mockRejectedValue(NO_ANSWER);
  await saveWeekAndAgree();
  assert.equal(state.phase, 'error');
  assert.equal(state.errorTitle, "Can't confirm");
  assert.match(state.errorMsg, /Couldn't confirm whether the week was saved/);
  assert.equal(state.confirm, null);
});

test('a saved week whose next week fails to load locks the app into a resync', async () => {
  db.loadActiveWeek.mockRejectedValue(NO_ANSWER);
  await saveWeekAndAgree();
  assert.equal(state.phase, 'error');
  assert.equal(state.errorTitle, "Can't load");
  assert.match(state.errorMsg, /The week was saved, but starting the next one failed/);
});

test('a second saveWeek asks nothing while the first is still running', async () => {
  let release;
  db.markWeekSaved.mockReturnValue(new Promise((r) => { release = r; }));
  const first = saveWeek();
  settleConfirm(true);
  await vi.waitFor(() => assert.equal(db.markWeekSaved.mock.calls.length, 1));
  await saveWeek();
  assert.equal(state.confirm, null);
  assert.equal(state.loadingMsg, 'Saving the week…', 'the running save keeps its loading screen');
  release();
  await first;
});
