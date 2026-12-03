// History-screen actions. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { MEAL_REQUEST_CEILING_MS } from './domain.js';
import { state, settleConfirm } from './store.svelte.js';
import { deleteWeek, loadHistory, retryHistory } from './history.js';

const REJECTED = { code: '42501', message: 'not allowed' };

beforeEach(() => {
  location.hash = '#/history/2026-07-27';
  state.phase = 'ready';
  state.historyError = '';
  state.history = [
    { id: 'w0', week_start: '2026-07-27' },
    { id: 'w-1', week_start: '2026-07-20' },
  ];
  vi.spyOn(db, 'deleteWeek').mockResolvedValue();
  vi.spyOn(db, 'listSavedWeeks').mockResolvedValue([{ id: 'w0', week_start: '2026-07-27' }]);
});

afterEach(() => {
  settleConfirm(false); // no test leaves a question open
  vi.restoreAllMocks();
});

async function deleteWeekAndAgree(id) {
  const done = deleteWeek(id);
  settleConfirm(true);
  await done;
}

test('deleteWeek asks first and names the week; a no deletes nothing', async () => {
  const done = deleteWeek('w0');
  assert.equal(state.confirm.title, 'Delete the week of 27 Jul 2026?');
  settleConfirm(false);
  await done;
  assert.equal(db.deleteWeek.mock.calls.length, 0);
  assert.equal(state.history.length, 2);
});

test('a deleted week leaves the list and the screen goes back to the list', async () => {
  state.historyDetail = '2026-07-27';
  await deleteWeekAndAgree('w0');
  assert.equal(state.historyDetail, null, 'closed with the delete, not a moment later when the address changes');
  assert.deepEqual(db.deleteWeek.mock.calls, [['w0']]);
  assert.deepEqual(state.history.map((w) => w.id), ['w-1']);
  assert.equal(location.hash, '#/history');
});

test('a week the server refuses to delete stays in the list, and a notice says why', async () => {
  db.deleteWeek.mockRejectedValue(REJECTED);
  await deleteWeekAndAgree('w0');
  assert.equal(state.history.length, 2);
  assert.equal(location.hash, '#/history/2026-07-27');
  assert.equal(state.confirm.title, 'Delete failed');
  assert.match(state.confirm.body, /not allowed/);

  db.deleteWeek.mockResolvedValue();
  await deleteWeekAndAgree('w0');
  assert.deepEqual(state.history.map((w) => w.id), ['w-1'], 'a refused delete does not block the next one');
});

test('a second deleteWeek asks nothing while the first is still running', async () => {
  let release;
  db.deleteWeek.mockReturnValue(new Promise((r) => { release = r; }));
  const first = deleteWeek('w0');
  settleConfirm(true);
  await vi.waitFor(() => assert.equal(db.deleteWeek.mock.calls.length, 1));
  await deleteWeek('w-1');
  assert.equal(state.confirm, null);
  release();
  await first;
  await deleteWeekAndAgree('w-1');
  assert.deepEqual(state.history, [], 'a finished delete frees the next one');
});

test('a deleteWeek that times out locks the app into a resync', async () => {
  vi.useFakeTimers();
  try {
    db.deleteWeek.mockReturnValue(new Promise(() => {}));
    const done = deleteWeek('w0');
    settleConfirm(true);
    await vi.advanceTimersByTimeAsync(MEAL_REQUEST_CEILING_MS + 1);
    await done;
    assert.equal(state.phase, 'error');
    assert.equal(state.confirm, null, 'no notice opens over the error screen');
    assert.equal(state.history.length, 2);
  } finally {
    vi.useRealTimers();
  }
});

test('loadHistory reads the saved weeks once and keeps them', async () => {
  state.history = null;
  await loadHistory();
  await loadHistory();
  assert.deepEqual(state.history, [{ id: 'w0', week_start: '2026-07-27' }]);
  assert.equal(db.listSavedWeeks.mock.calls.length, 1);
});

test('a failed loadHistory says why, and retryHistory clears that and reads again', async () => {
  state.history = null;
  db.listSavedWeeks.mockRejectedValueOnce(new Error('offline'));
  await loadHistory();
  assert.equal(state.history, null);
  assert.equal(state.historyError, "Couldn't load past weeks: offline");
  const retried = retryHistory();
  assert.equal(state.historyError, '', 'the old failure goes while the retry runs');
  await retried;
  assert.equal(state.history.length, 1);
});
