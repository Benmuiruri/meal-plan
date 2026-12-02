// Store tests: state, saving and the actions, run against fake Supabase clients.
// Run with: npm test

import { test, beforeEach } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import {
  state, scheduleSave, flushSave, performSaveWeek, signIn, confirmSheet, settleConfirm, noticeSheet,
} from './store.svelte.js';
import { clearPicks, changeWeekStart, retryBrokenPhotos } from './meals.js';
import { removeStaple, addGroceryItem, promoteOneOffs } from './budget.js';
import { sleep, fakeWeeksClient, fakeWeeksReader, fakeDeleteTable, fakeStaplesTable } from './test-fakes.js';

// jsdom's visibilityState is read-only; the tests set it the way the old fake page allowed
Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true });

beforeEach(() => {
  state.phase = 'ready';
  state.saveStatus = 'saved';
  state.saveErrorPermanent = false;
  state.errorMsg = '';
  state.signinEmail = '';
  state.session = null;
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: 2500, status: 'draft',
    picks: { mains: [], breakfasts: [] }, days: {},
    groceries: [{ id: 'g1', stapleId: 's1', name: 'Eggs', price: 100, checked: false }],
  };
  db.client = fakeWeeksClient();
});

const authClient = (result) => ({ auth: { signInWithPassword: async () => result } });

test('signIn maps invalid credentials to a friendly error by stable code', async () => {
  db.client = authClient({ data: {}, error: { code: 'invalid_credentials', message: 'anything Supabase says' } });
  assert.equal(await signIn('a@b.com', 'wrong'), false);
  assert.equal(state.errorMsg, 'Wrong email or password.');
  assert.equal(state.signinEmail, 'a@b.com');  // survives the form re-render
  assert.equal(state.session, null);
});

test('signIn falls back to matching the legacy message when no code is present', async () => {
  db.client = authClient({ data: {}, error: { message: 'Invalid login credentials' } });
  assert.equal(await signIn('a@b.com', 'wrong'), false);
  assert.equal(state.errorMsg, 'Wrong email or password.');
});

test('signIn surfaces other auth errors verbatim', async () => {
  db.client = authClient({ data: {}, error: { code: 'over_request_rate_limit', message: 'Too many requests' } });
  assert.equal(await signIn('a@b.com', 'pw'), false);
  assert.equal(state.errorMsg, 'Too many requests');
});

test('signIn success stores the session, clears the error and the kept email', async () => {
  state.errorMsg = 'stale';
  state.signinEmail = 'typoed@example.com';   // left over from a failed attempt
  const session = { user: { id: 'u1' } };
  db.client = authClient({ data: { session }, error: null });
  assert.equal(await signIn('a@b.com', 'right'), true);
  assert.equal(state.session, session);
  assert.equal(state.errorMsg, '');
  assert.equal(state.signinEmail, '', 'a failed address must not pre-fill a future sign-in');
});

test('saveWeek restores a vanished row on the natural key and adopts the canonical id', async () => {
  db.client = fakeWeeksClient({ matchedRows: [], restoredId: 'w2' });
  await assert.doesNotReject(db.saveWeek(state.week));
  const upserts = db.client.ops('upsert');
  assert.equal(upserts.length, 1);
  // conflict target is (user_id, week_start), never the id — another device
  // may have recreated this week under a fresh uuid
  assert.equal(upserts[0].opts.onConflict, 'user_id,week_start');
  assert.equal('id' in upserts[0].payload, false);
  assert.equal(upserts[0].payload.user_id, 'u1');
  assert.equal(upserts[0].payload.budget, 2500);        // same content
  assert.equal(state.week.id, 'w2');                    // adopted the canonical row
});

test('saveWeek fails loudly when the restore also fails', async () => {
  db.client = fakeWeeksClient({ matchedRows: [], failUpsertWith: { message: 'conflict' } });
  await assert.rejects(db.saveWeek(state.week));
});

test('saveWeek refuses to restore from an incomplete week object', async () => {
  db.client = fakeWeeksClient({ matchedRows: [] });
  delete state.week.user_id;
  await assert.rejects(db.saveWeek(state.week), /incomplete/);
  assert.equal(db.client.ops('upsert').length, 0);
});

test('saveWeek does not upsert when the update matched a row', async () => {
  await db.saveWeek(state.week);
  assert.equal(db.client.ops('upsert').length, 0);
});

test('scheduleSave debounces: two rapid edits produce one request', async () => {
  scheduleSave();
  assert.equal(state.saveStatus, 'saving');
  await sleep(100);
  scheduleSave();                              // resets the 800ms window
  await sleep(1100);
  assert.equal(db.client.ops('update').length, 1);
  assert.equal(state.saveStatus, 'saved');
});

test('flushSave failure marks error and keeps edits; retry with the same row recovers', async () => {
  db.client = fakeWeeksClient({ failWith: { message: 'network down' } });
  await flushSave();
  assert.equal(state.saveStatus, 'error');
  assert.equal(state.week.budget, 2500);       // nothing was thrown away
  db.client = fakeWeeksClient();
  await flushSave();                            // what the Retry button calls
  assert.equal(state.saveStatus, 'saved');
});

test('saves are serialized and a stale completion cannot stamp Saved over pending work', async () => {
  db.client = fakeWeeksClient({ delayMs: 60 });
  state.saveStatus = 'saving';
  const first = flushSave();                   // request A, in flight for 60ms
  await sleep(10);
  await flushSave();                           // must defer behind A, not overlap
  assert.equal(db.client.ops('update').length, 1);
  await first;
  // A has completed but the deferred flush is still pending — A must NOT
  // have declared the state saved (delete the !saveTimer guard and this fails)
  assert.equal(state.saveStatus, 'saving');
  await sleep(300);                            // deferred flush fires after A lands
  assert.equal(db.client.ops('update').length, 2);
  assert.equal(state.saveStatus, 'saved');
});

test('a flush deferred behind an in-flight request fires immediately once the tab is hidden', async () => {
  try {
    db.client = fakeWeeksClient({ delayMs: 60 });
    state.saveStatus = 'saving';
    const first = flushSave();                 // request A, in flight
    await sleep(10);
    await flushSave();                         // deferred onto the 200ms timer
    document.visibilityState = 'hidden';
    await first;                               // A completes while hidden
    await sleep(20);                           // far below the 200ms timer —
    assert.equal(db.client.ops('update').length, 2); // — the re-flush must not wait for it
    await sleep(150);                          // let the trailing request settle
    assert.equal(state.saveStatus, 'saved');
  } finally {
    document.visibilityState = 'visible';      // never leak a hidden document to later tests
  }
});

test('retryBrokenPhotos clears every broken flag and reports whether any were set', () => {
  state.meals = [{ id: 'a', photoBroken: true }, { id: 'b' }, { id: 'c', photoBroken: true }];
  assert.equal(retryBrokenPhotos(), true);
  assert.ok(state.meals.every((m) => !('photoBroken' in m)));
  assert.equal(retryBrokenPhotos(), false, 'nothing to retry → no render needed');
});

test('a flushed save carries the week identity — a repointed Monday persists', async () => {
  db.client = fakeWeeksClient();
  state.week.week_start = '2026-07-27';
  scheduleSave();
  await flushSave();
  const up = db.client.ops('update').find((c) => !c.payload.status);
  assert.equal(up.payload.week_start, '2026-07-27',
    'without week_start in the payload, repointing evaporates on the next flush');
});

test('performSaveWeek runs flush, status flip, next draft — in that order', async () => {
  state.session = { user: { id: 'u1' } };
  state.history = [{ id: 'stale' }];
  db.client = fakeWeeksReader({ latest: { id: 'w1', status: 'saved', week_start: '2026-08-03' } });
  assert.equal((await performSaveWeek('2026-08-03')).outcome, 'done');
  // two selects: the draft probe (empty — it was just flipped), then the anchor
  assert.deepEqual(db.client.log, ['flush-week', 'flip-status', 'select', 'select', 'insert'],
    'reordering the flow is a different flow');
  assert.equal(state.week.week_start, '2026-08-10'); // computed by nextDraftStart, not the fake
  assert.equal(state.week.id, 'new-week');
  assert.equal(state.history, null, 'the cached list no longer has the newest week');
});

test('performSaveWeek refuses to freeze a week whose sync failed', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ failWith: { message: 'down' } });
  assert.equal((await performSaveWeek('2026-08-03')).outcome, 'dirty');
  assert.ok(!db.client.log.includes('flip-status'), 'stale data must never become the record');
  assert.equal(state.saveStatus, 'error');
});

test('performSaveWeek waits out an in-flight flush AND its deferred re-queue before flipping', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ latest: { id: 'w1', status: 'saved', week_start: '2026-08-03' }, delayMs: 40 });
  scheduleSave();                          // status → 'saving', debounce armed
  const inflight = flushSave();            // consumes the debounce; pipeline mid-flight
  const result = await performSaveWeek('2026-08-03');
  await inflight;
  assert.equal(result.outcome, 'done', 'a healthy pipeline mid-flush is not a dirty week');
  const lastFlush = db.client.log.lastIndexOf('flush-week');
  assert.ok(db.client.log.filter((op) => op === 'flush-week').length >= 2,
    'the deferred re-queue ran — the wait loop was genuinely entered');
  assert.ok(db.client.log.indexOf('flip-status') > lastFlush, 'the flip waits for full quiescence');
});

test('a pipeline that ends in error while save-week waits still reports dirty', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ failWith: { message: 'down' }, delayMs: 40 });
  scheduleSave();
  const inflight = flushSave();
  const result = await performSaveWeek('2026-08-03');
  await inflight;
  assert.equal(result.outcome, 'dirty');
  assert.ok(!db.client.log.includes('flip-status'));
  await sleep(250); // let the deferred re-queue fire and fail against our own fake
});

test('the quiescence wait has a ceiling — a hung pipeline exits dirty with an honest status', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ latest: { id: 'w1', status: 'saved', week_start: '2026-08-03' }, hang: 1 });
  scheduleSave();                          // status → 'saving'
  const inflight = flushSave();            // hangs until release()
  state.saveErrorPermanent = true;         // last observed failure was permanent
  const result = await performSaveWeek('2026-08-03', 120);
  assert.equal(result.outcome, 'dirty');
  assert.equal(state.saveStatus, 'error', 'the chip must not read "Saving" forever');
  assert.equal(state.saveErrorPermanent, true, 'the ceiling reports staleness, it does not invent a failure class');
  assert.ok(!db.client.log.includes('flip-status'));
  // a re-entry while the request is still hung must exit at once, not
  // freeze the screen for another full ceiling
  const t0 = Date.now();
  assert.equal((await performSaveWeek('2026-08-03', 5000)).outcome, 'dirty');
  assert.ok(Date.now() - t0 < 1000, 'no second full-ceiling wait');
  db.client.release();                     // un-hang, then drain our own timers
  await inflight;
  await sleep(300);
});

test('after a vanished row, a retry restores it via the flush self-heal and then freezes it', async () => {
  state.session = { user: { id: 'u1' } };
  // row vanishes between first flush and first flip; the retry's flush
  // self-heals by upsert and the flip lands on the restored row
  let exists = true;
  let flips = 0;
  const log = [];
  db.client = { from() {
    const q = { op: 'select', payload: null, opts: null, statusVal: null };
    const b = {
      select: () => b, maybeSingle: () => b, single: () => b, limit: () => b,
      order: () => b, eq: (col, val) => { if (col === 'status') q.statusVal = val; return b; },
      insert: (p) => { q.op = 'insert'; q.payload = p; return b; },
      update: (p) => { q.op = 'update'; q.payload = p; return b; },
      upsert: (p, o) => { q.op = 'upsert'; q.payload = p; q.opts = o; return b; },
      then(resolve) {
        const isFlip = q.op === 'update' && q.payload?.status === 'saved';
        log.push(isFlip ? 'flip' : q.op);
        if (isFlip) {
          flips++;
          if (flips === 1) { exists = false; return void resolve({ data: [], error: null }); }
          return void resolve({ data: exists ? [{ id: state.week.id }] : [], error: null });
        }
        if (q.op === 'update') return void resolve({ data: exists ? [{ id: state.week.id }] : [], error: null });
        if (q.op === 'upsert') { exists = true; return void resolve({ data: { id: 'w-restored' }, error: null }); }
        if (q.op === 'insert') return void resolve({ data: { id: 'w-next', status: 'draft', ...q.payload }, error: null });
        // the draft probe finds nothing (the row was just flipped); the
        // anchor select sees the restored saved row
        return void resolve({ data: q.statusVal === 'draft' ? null
          : { id: 'w-restored', status: 'saved', week_start: state.week.week_start }, error: null });
      },
    };
    return b;
  } };
  const first = await performSaveWeek('2026-08-03');
  assert.equal(first.outcome, 'save-failed');
  assert.equal(first.error.weekRowGone, true);
  const second = await performSaveWeek('2026-08-03');
  assert.equal(second.outcome, 'done', 'the advice "retrying restores it" is true end to end');
  assert.ok(log.includes('upsert'), 'the self-heal actually ran');
  assert.equal(state.week.id, 'w-next', 'and the flow finished on a fresh draft');
});

test('a REJECTED status flip (coded) changes nothing and reports save-failed with the reason', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ failStatusUpdate: { code: '42501', message: 'permission denied' } });
  const { outcome, error } = await performSaveWeek('2026-08-03');
  assert.equal(outcome, 'save-failed');
  assert.equal(error.message, 'permission denied', 'the reason survives to the caller');
  assert.equal(state.week.status, 'draft');
  assert.equal(db.client.inserts.length, 0);
});

test('an UNKNOWN flip outcome (no code) reports save-unknown — the row may be frozen', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ failStatusUpdate: { message: 'TypeError: Failed to fetch' } });
  assert.equal((await performSaveWeek('2026-08-03')).outcome, 'save-unknown');
  assert.equal(db.client.inserts.length, 0, 'no next draft on an unconfirmed save');
});

test('a vanished row is a KNOWN outcome: save-failed, flagged, and retryable', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ flipZeroRows: true });
  const { outcome, error } = await performSaveWeek('2026-08-03');
  assert.equal(outcome, 'save-failed', 'PostgREST answered — nothing about this is unknowable');
  assert.equal(error.weekRowGone, true);
  assert.match(error.message, /retrying restores it/, 'the advice is true: the flush self-heal recreates the row');
});

test('a failed next-draft load still flips memory to saved — the record cannot resurrect as a draft', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ failSelect: true });
  const frozen = state.week;
  assert.equal((await performSaveWeek('2026-08-03')).outcome, 'load-failed');
  // the self-heal upsert writes week.status verbatim — this is what stops it
  // un-saving the record if the frozen row ever needs restoring
  assert.equal(frozen.status, 'saved');
  assert.equal(state.week, frozen, 'no half-initialized draft is installed');
  assert.equal(state.history, null);
});

test('performSaveWeek is single-flight: the second tap of a double-tap is busy', async () => {
  state.session = { user: { id: 'u1' } };
  db.client = fakeWeeksReader({ latest: { id: 'w1', status: 'saved', week_start: '2026-08-03' }, delayMs: 25 });
  const [first, second] = await Promise.all([performSaveWeek('2026-08-03'), performSaveWeek('2026-08-03')]);
  assert.equal(first.outcome, 'done');
  assert.equal(second.outcome, 'busy');
  assert.equal(db.client.inserts.length, 1, 'exactly one next draft, no unique-key collision');
});

test('confirmSheet parks one question and settleConfirm answers it exactly once', async () => {
  const p = confirmSheet({ title: 'Sure?', body: 'Really.', confirmLabel: 'Yes' });
  assert.ok(state.confirm, 'the question sits in state for render to pick up');
  settleConfirm(true);
  assert.equal(await p, true);
  assert.equal(state.confirm, null, 'settling clears the question');
  settleConfirm(false); // nothing open — a stray teardown answer must be a no-op

  const q = confirmSheet({ title: 'Again?', body: 'Still.', confirmLabel: 'Yes' });
  settleConfirm(false);
  settleConfirm(true); // a late second answer lands on nothing
  assert.equal(await q, false);

  // a second ask while one is open must answer the first, not strand it
  const first = confirmSheet({ title: 'First?', body: 'One.', confirmLabel: 'Yes' });
  const second = confirmSheet({ title: 'Second?', body: 'Two.', confirmLabel: 'Yes' });
  assert.equal(await first, false, 'the clobbered question resolves instead of dangling');
  assert.equal(state.confirm.title, 'Second?', 'the new question is the open one');
  settleConfirm(true);
  assert.equal(await second, true);
});

test('a notice is a one-answer question on the same slot: any way out resolves it', async () => {
  const n = noticeSheet({ title: '7 already selected', body: 'Unpick one first.' });
  assert.equal(state.confirm.notice, true, 'the notice flag drops the Cancel button');
  assert.equal(state.confirm.confirmLabel, 'Okay');
  settleConfirm(false); // backdrop, Escape, back — the answer is never read
  await n;
  assert.equal(state.confirm, null);
});

// ── the week picker: any date → its Monday, saved weeks refuse ─────────

test('changeWeekStart snaps to the Monday and repoints the draft', async () => {
  state.history = [];                        // History visited, nothing saved
  const p = changeWeekStart('2026-07-29');   // a Wednesday
  assert.equal(await p, true);
  assert.equal(state.week.week_start, '2026-07-27');
  assert.equal(state.saveStatus, 'saving', 'the repointed week is on its way to the server');
  db.client = fakeWeeksClient();
  await flushSave();                         // disarm the debounce this test armed
});

test('changeWeekStart refuses a Monday that already holds a saved week', async () => {
  state.history = [{ id: 'w8', week_start: '2026-07-27', status: 'saved' }];
  assert.equal(await changeWeekStart('2026-07-28'), false);
  assert.equal(state.week.week_start, '2026-08-03', 'the draft keeps its week');
  assert.ok(state.confirm?.notice, 'the refusal explains itself');
  assert.match(state.confirm.body, /History/, 'and points at where the saved week lives');
  settleConfirm(true);
  assert.equal(state.saveStatus, 'saved', 'a refused repoint arms no save');
});

test('changeWeekStart fetches saved weeks when History was never visited, and caches them', async () => {
  state.history = null;
  state.historyError = 'stale failure from an earlier visit';
  db.client = fakeWeeksReader({ saved: [{ id: 'w8', week_start: '2026-07-27', status: 'saved' }] });
  assert.equal(await changeWeekStart('2026-07-27'), false);
  assert.equal(state.week.week_start, '2026-08-03');
  assert.deepEqual(state.history.map((w) => w.week_start), ['2026-07-27'], 'the lookup seeds the history cache');
  // loadHistory early-returns on a populated cache, so a stale error would
  // stay painted over rows this very lookup proved loadable
  assert.equal(state.historyError, '', 'a successful lookup clears the stale History failure');
  settleConfirm(true);
});

test('changeWeekStart on a failed lookup changes nothing and says so', async () => {
  state.history = null;
  db.client = fakeWeeksReader({ failSelect: true });
  assert.equal(await changeWeekStart('2026-07-27'), null);
  assert.equal(state.week.week_start, '2026-08-03');
  assert.equal(state.history, null, 'a failed lookup must not cache an empty history');
  assert.ok(state.confirm?.notice, 'the failure is surfaced, not swallowed');
  settleConfirm(true);
  assert.equal(state.saveStatus, 'saved');
});

test('changeWeekStart treats the same week, an emptied field and garbage as no-ops', async () => {
  state.history = [];
  assert.equal(await changeWeekStart('2026-08-05'), null, 'same week, different day — nothing to do');
  assert.equal(await changeWeekStart(''), null, 'a cleared field restores, never repoints');
  // a degraded type="date" is a plain text field — neither free prose nor a
  // shape-valid impossible date may escape as a RangeError from the date maths
  assert.equal(await changeWeekStart('next tuesday'), null, 'free text restores, never throws');
  assert.equal(await changeWeekStart('2026-02-30'), null, 'an impossible date restores, never throws');
  assert.equal(await changeWeekStart('2026-13-01'), null, 'an impossible month too');
  assert.equal(state.week.week_start, '2026-08-03');
  assert.equal(state.confirm, null, 'no-ops ask nothing');
  assert.equal(state.saveStatus, 'saved', 'no-ops arm no save');
});

test('clearing empties the tab the question named and leaves the other alone', async () => {
  state.week.picks = { mains: ['m1', 'm2'], breakfasts: ['b1'] };
  const p = clearPicks('mains');
  assert.ok(state.confirm, 'starting over is a question, not a silent wipe');
  settleConfirm(true);
  assert.equal(await p, true);
  assert.deepEqual(state.week.picks.mains, []);
  assert.deepEqual(state.week.picks.breakfasts, ['b1'], 'the tab nobody asked about keeps its picks');
  assert.equal(state.saveStatus, 'saving', 'the emptied week is on its way to the server');
  db.client = fakeWeeksClient();
  await flushSave();                       // disarm the debounce this test armed
});

test('a declined clear changes nothing and saves nothing', async () => {
  state.week.picks = { mains: ['m1', 'm2'], breakfasts: [] };
  const p = clearPicks('mains');
  settleConfirm(false);
  assert.equal(await p, false);
  assert.deepEqual(state.week.picks.mains, ['m1', 'm2']);
  assert.equal(state.saveStatus, 'saved', 'a cancelled question must not arm a save');
});

test('nothing picked is its own answer — no question, no save', async () => {
  state.week.picks = { mains: [], breakfasts: ['b1'] };
  assert.equal(await clearPicks('mains'), null,
    'null is "there was nothing to clear" — false would read as "you cancelled"');
  assert.equal(state.confirm, null, 'no question was ever asked');
  assert.equal(state.saveStatus, 'saved');
});

test('clearing empties the days those picks filled and keeps the lunches you typed', async () => {
  state.week.picks = { mains: ['m1', 'm2'], breakfasts: ['b1'] };
  state.week.days = {
    mon: { dinner: 'm1', breakfast: 'b1', lunch: 'Leftovers' },
    tue: { dinner: 'm2', breakfast: null },
  };
  const p = clearPicks('mains');
  settleConfirm(true);
  await p;
  assert.equal(state.week.days.mon.dinner, null, 'the dinner it filled goes back to empty');
  assert.equal(state.week.days.tue.dinner, null);
  assert.equal(state.week.days.mon.breakfast, 'b1', 'the other tab keeps the days it filled');
  assert.equal(state.week.days.mon.lunch, 'Leftovers', 'a lunch you typed is your words, not a pick');
  db.client = fakeWeeksClient();
  await flushSave();
});

// no path reaches this today; the guard is kept because scheduleSave persists
// state.week, so a swap mid-question would mutate one week and save another

test('a week swapped mid-question abandons the clear instead of gutting the one that replaced it', async () => {
  state.week.picks = { mains: ['m1', 'm2'], breakfasts: [] };
  const abandoned = state.week;
  const p = clearPicks('mains');
  state.week = { ...abandoned, picks: { mains: ['m9'], breakfasts: [] }, days: {} };
  settleConfirm(true);
  try {
    assert.equal(await p, null, 'the week the question named is gone — its answer cannot travel');
    assert.deepEqual(abandoned.picks.mains, ['m1', 'm2'], 'the discarded week is left as it was');
    assert.deepEqual(state.week.picks.mains, ['m9'], 'and the fresh one keeps what it arrived with');
    assert.equal(state.saveStatus, 'saved', 'nothing was saved either');
  } finally {
    // deleting the guard is what this test catches, and that path DOES arm the
    // debounce — one red test, not one red test plus a timer loose in the suite
    settleConfirm(false);
    db.client = fakeWeeksClient();
    await flushSave();
  }
});

// the wall's answer is a return value nobody reads, so without this the tap
// that reached it produces nothing. It does paint: confirm-yes only exists
// where render() drew the sheet, so the answer always arrives in a screen phase

test('a wall that fires says so — a confirmed tap is never answered with silence', async () => {
  state.week.picks = { mains: ['m1', 'm2'], breakfasts: [] };
  const p = clearPicks('mains');
  state.week = { ...state.week, picks: { mains: ['m9'], breakfasts: [] }, days: {} };
  settleConfirm(true);
  try {
    await p;
    assert.ok(state.confirm?.notice, 'the tap produced something to look at');
    assert.match(state.confirm.title, /moved on/);
  } finally {
    // deleting the guard reaches scheduleSave, and the assertions above would
    // throw first: beforeEach clears neither the timer nor state.confirm
    settleConfirm(false);
    db.client = fakeWeeksClient();
    await flushSave();
  }
});

test('the question counts what it is about to drop, in the words of the tab it names', async () => {
  state.week.picks = { mains: ['m1', 'm2', 'm3', 'm4'], breakfasts: ['b1'] };
  const many = clearPicks('mains');
  assert.equal(state.confirm.title, 'Clear 4 picked mains?');
  assert.equal(state.confirm.confirmLabel, 'Clear');
  settleConfirm(false);
  await many;

  const one = clearPicks('breakfasts');
  assert.equal(state.confirm.title, 'Clear 1 picked breakfast?', 'one pick is not "1 breakfasts"');
  settleConfirm(false);
  await one;
});

test('removeStaple asks first, and no answer deletes nothing', async () => {
  state.staples = [{ id: 's1', name: 'Eggs' }, { id: 's2', name: 'Milk' }];
  db.client = fakeDeleteTable();
  const p = removeStaple('s1');
  assert.match(state.confirm.title, /^Remove Eggs from your staples\?$/);
  settleConfirm(false);
  assert.equal(await p, false);
  assert.equal(db.client.deletes.length, 0);
  assert.equal(state.staples.length, 2);
  assert.equal(state.week.groceries.length, 1);
  assert.equal(state.saveStatus, 'saved');
});

test('removeStaple deletes the staple and takes it off this week’s list', async () => {
  state.staples = [{ id: 's1', name: 'Eggs' }, { id: 's2', name: 'Milk' }];
  state.week.groceries.push({ id: 'g2', stapleId: 's2', name: 'Milk', price: 50 });
  db.client = fakeDeleteTable();
  const p = removeStaple('s1');
  settleConfirm(true);
  assert.equal(await p, true);
  assert.deepEqual(db.client.deletes[0].filters, [['id', 's1']]);
  assert.deepEqual(state.staples.map((s) => s.id), ['s2']);
  assert.deepEqual(state.week.groceries.map((g) => g.id), ['g2'],
    'a removed staple must not keep counting in the week’s total');
  assert.equal(state.saveStatus, 'saving', 'the shorter list is on its way to the server');
  db.client = fakeWeeksClient();
  await flushSave(); // disarm the debounce this test armed
});

test('a rejected removeStaple changes nothing and says why', async () => {
  state.staples = [{ id: 's1', name: 'Eggs' }];
  db.client = fakeDeleteTable({ failWith: { code: '42501', message: 'RLS says no' } });
  const p = removeStaple('s1');
  settleConfirm(true);
  assert.equal(await p, null);
  assert.equal(state.staples.length, 1);
  assert.equal(state.week.groceries.length, 1);
  assert.ok(state.confirm?.notice, 'the failure is surfaced, not swallowed');
  assert.match(state.confirm.body, /RLS says no/);
  settleConfirm(true);
  assert.equal(state.saveStatus, 'saved');
});

test('a timed-out removeStaple locks the app into a resync', async () => {
  state.staples = [{ id: 's1', name: 'Eggs' }];
  const late = Object.assign(new Error('took too long'), { timedOut: true });
  db.client = { from: () => ({ delete() { return this; }, eq: () => Promise.reject(late) }) };
  const p = removeStaple('s1');
  settleConfirm(true);
  assert.equal(await p, null);
  assert.equal(state.phase, 'error', 'the delete may still land — only a resync knows');
  assert.equal(state.staples.length, 1, 'an unknown outcome claims nothing');
});

test('addGroceryItem saves a new name as the last staple and ticks it at the typed price', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [{ id: 's1', name: 'Eggs', sort_order: 0 }, { id: 's2', name: 'Bread', sort_order: 4 }];
  state.week.groceries = [];
  db.client = fakeStaplesTable();
  assert.equal(await addGroceryItem('  Milk ', '150'), true);
  assert.deepEqual(db.client.inserts[0].payload, { user_id: 'u1', name: 'Milk', sort_order: 5 },
    'it lands after the last staple, whatever the gaps');
  assert.deepEqual(state.staples.map((s) => s.id), ['s1', 's2', 's9']);
  assert.equal(state.week.groceries.length, 1);
  assert.deepEqual({ ...state.week.groceries[0], id: undefined },
    { id: undefined, stapleId: 's9', name: 'Milk', price: 150 });
  assert.equal(state.itemDraft, null, 'a saved item empties the add box');
  assert.equal(state.saveStatus, 'saving');
  db.client = fakeWeeksClient();
  await flushSave();
});

test('addGroceryItem with no price ticks the new staple with no price', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [];
  state.week.groceries = [];
  db.client = fakeStaplesTable();
  await addGroceryItem('Milk', '');
  assert.equal(db.client.inserts[0].payload.sort_order, 0, 'the first staple of an empty list');
  assert.equal(state.week.groceries[0].price, null);
  db.client = fakeWeeksClient();
  await flushSave();
});

test('addGroceryItem ticks a staple that already has the name instead of adding a copy', async () => {
  state.staples = [{ id: 's1', name: 'Eggs', last_price: 100 }];
  state.week.groceries = [];
  db.client = fakeStaplesTable();
  assert.equal(await addGroceryItem('  eGGs ', ''), true);
  assert.equal(db.client.inserts.length, 0, 'no duplicate staple');
  assert.deepEqual({ ...state.week.groceries[0], id: undefined },
    { id: undefined, stapleId: 's1', name: 'Eggs', price: 100 },
    'with no typed price it ticks the way the tick box does, starting price and all');
  state.week.groceries = [];
  await addGroceryItem('eggs', '130');
  assert.equal(state.week.groceries[0].price, 130, 'a typed price beats the starting price');
  db.client = fakeWeeksClient();
  await flushSave();
});

test('addGroceryItem on an already-ticked staple: a typed price replaces, an empty one leaves it', async () => {
  state.staples = [{ id: 's1', name: 'Eggs', last_price: 100 }];
  db.client = fakeStaplesTable();
  await addGroceryItem('EGGS', '150');
  assert.equal(state.week.groceries.length, 1, 'still one Eggs row');
  assert.equal(state.week.groceries[0].price, 150);
  await addGroceryItem('eggs', '');
  assert.equal(state.week.groceries[0].price, 150, 'an empty price box wipes nothing');
  db.client = fakeWeeksClient();
  await flushSave();
});

test('a rejected addGroceryItem adds nothing, says why, and keeps what was typed', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [];
  state.week.groceries = [];
  db.client = fakeStaplesTable({ failWith: { code: '42501', message: 'RLS says no' } });
  assert.equal(await addGroceryItem('Milk', '150'), null);
  assert.equal(state.staples.length, 0);
  assert.equal(state.week.groceries.length, 0);
  assert.match(state.confirm?.body ?? '', /RLS says no/, 'the failure is surfaced, not swallowed');
  assert.deepEqual(state.itemDraft, { name: 'Milk', price: '150' }, 'retyping is not the price of a bad connection');
  settleConfirm(true);
  assert.equal(state.saveStatus, 'saved');
});

test('a timed-out addGroceryItem locks the app into a resync', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [];
  const late = Object.assign(new Error('took too long'), { timedOut: true });
  db.client = { from: () => ({ insert() { return this; }, select() { return this; }, single: () => Promise.reject(late) }) };
  assert.equal(await addGroceryItem('Milk', '150'), null);
  assert.equal(state.phase, 'error', 'the insert may still land — only a resync knows');
});

test('addGroceryItem is one write at a time, and a blank name is nothing', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [];
  state.week.groceries = [];
  db.client = fakeStaplesTable();
  const first = addGroceryItem('Milk', '');
  assert.equal(await addGroceryItem('Milk', ''), null, 'a double-tap must not insert twice');
  await first;
  assert.equal(db.client.inserts.length, 1);
  assert.equal(await addGroceryItem('   ', '5'), null);
  assert.equal(state.week.groceries.length, 1);
  db.client = fakeWeeksClient();
  await flushSave();
});

// ── on load, a week row with no live staple behind it becomes one ─────
const rowsOf = (week) => week.groceries.map(({ stapleId, name, price }) => ({ stapleId, name, price }));

test('promoteOneOffs turns a one-off into a staple, ticked at its own price', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [{ id: 's1', name: 'Eggs', sort_order: 0 }];
  state.week.groceries.push({ id: 'g2', stapleId: null, name: 'Cake', price: 900 });
  db.client = fakeStaplesTable();
  await promoteOneOffs();
  assert.deepEqual(db.client.inserts[0].payload, { user_id: 'u1', name: 'Cake', sort_order: 1 });
  assert.deepEqual(rowsOf(state.week), [
    { stapleId: 's1', name: 'Eggs', price: 100 },
    { stapleId: 's9', name: 'Cake', price: 900 },
  ]);
  assert.equal(state.saveStatus, 'saving', 'the linked rows are on their way to the server');
  db.client = fakeWeeksClient();
  await flushSave();
});

test('promoteOneOffs links a one-off to the staple that has its name, and its price wins', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [{ id: 's1', name: 'Eggs', last_price: 80 }, { id: 's2', name: 'Milk', last_price: 60 }];
  state.week.groceries.push(
    { id: 'g2', stapleId: null, name: 'eggs ', price: 130 },  // Eggs is ticked at 100
    { id: 'g3', stapleId: null, name: 'MILK', price: 70 },    // Milk is not ticked
  );
  db.client = fakeStaplesTable();
  await promoteOneOffs();
  assert.equal(db.client.inserts.length, 0, 'no duplicate staples');
  assert.deepEqual(rowsOf(state.week), [
    { stapleId: 's1', name: 'Eggs', price: 130 },
    { stapleId: 's2', name: 'Milk', price: 70 },
  ]);
  db.client = fakeWeeksClient();
  await flushSave();
});

test('promoteOneOffs brings back a staple removed elsewhere while this week still had it ticked', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [];                               // s1 was removed on the other phone
  db.client = fakeStaplesTable();
  await promoteOneOffs();
  assert.deepEqual(rowsOf(state.week), [{ stapleId: 's9', name: 'Eggs', price: 100 }],
    'a row nobody can see on the Budget tab must not keep counting in the total');
  db.client = fakeWeeksClient();
  await flushSave();
});

test('promoteOneOffs with every row linked writes nothing', async () => {
  state.staples = [{ id: 's1', name: 'Eggs' }];
  db.client = fakeStaplesTable();
  await promoteOneOffs();
  assert.equal(db.client.inserts.length, 0);
  assert.equal(state.saveStatus, 'saved', 'no save armed on an ordinary load');
});

test('a failed promoteOneOffs throws, so loading stops on the error screen', async () => {
  state.session = { user: { id: 'u1' } };
  state.staples = [];
  db.client = fakeStaplesTable({ failWith: { code: '42501', message: 'RLS says no' } });
  await assert.rejects(promoteOneOffs(), (err) => err.code === '42501');
  assert.equal(state.saveStatus, 'saved', 'a half-done conversion is never saved');
});
