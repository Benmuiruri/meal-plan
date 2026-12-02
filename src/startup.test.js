// Starting the app, signing in and out, and the browser events. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { state, confirmSheet, settleConfirm, scheduleSave, flushSave } from './store.svelte.js';
import { start, loadData, resync, showScreen, signIn } from './startup.js';

Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true });

const session = { user: { id: 'u1' } };
const meals = [{ id: 'm1', name: 'Steak', kind: 'main', archived: false }];
const staples = [{ id: 's1', name: 'Eggs', last_price: 100 }];
const freshWeek = () => ({
  id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
  picks: { mains: [], breakfasts: [] }, days: {}, groceries: [],
});

// Only the sign-in half of Supabase; emit() plays an event from it.
function fakeAuthClient(current = null) {
  const client = {
    emit: () => {},
    auth: {
      onAuthStateChange(listener) { client.emit = listener; },
      getSession: async () => ({ data: { session: current } }),
    },
  };
  return client;
}

beforeEach(() => {
  location.hash = '#/pick';
  document.visibilityState = 'visible';
  state.phase = 'loading';
  state.session = null;
  state.errorMsg = '';
  state.signinEmail = '';
  state.meals = [];
  state.staples = [];
  state.week = null;
  state.history = null;
  state.historyError = '';
  state.historyDetail = null;
  state.saveStatus = 'saved';
  state.lifted = null;
  state.addOpen = false;
  state.editId = null;
  state.editName = '';
  state.mealSaving = false;
  db.client = null;
  vi.spyOn(db, 'loadLibrary').mockResolvedValue({ meals, staples });
  vi.spyOn(db, 'seedMeals').mockResolvedValue(meals);
  vi.spyOn(db, 'seedStaples').mockResolvedValue(staples);
  vi.spyOn(db, 'loadActiveWeek').mockImplementation(async () => freshWeek());
  vi.spyOn(db, 'listSavedWeeks').mockResolvedValue([{ id: 'w0', week_start: '2026-07-27' }]);
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
});

afterEach(async () => {
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
  vi.restoreAllMocks();
});

test('start with no Supabase client shows the setup screen', async () => {
  await start(null);
  assert.equal(state.phase, 'config');
});

test('start with nobody signed in shows the sign-in screen and loads nothing', async () => {
  await start(() => fakeAuthClient());
  assert.equal(state.phase, 'signin');
  assert.equal(db.loadLibrary.mock.calls.length, 0);
});

test('start with a session loads the meals, the staples and the week, and opens the screen in the address', async () => {
  location.hash = '#/budget';
  await start(() => fakeAuthClient(session));
  assert.equal(state.session, session);
  assert.equal(state.meals.length, 1);
  assert.equal(state.staples.length, 1);
  assert.equal(state.week.id, 'w1');
  assert.deepEqual(db.loadActiveWeek.mock.calls[0][0], 'u1');
  assert.equal(state.phase, 'ready');
  assert.equal(state.route, 'budget');
  assert.equal(db.seedMeals.mock.calls.length, 0, 'a filled library is never seeded');
  assert.equal(db.seedStaples.mock.calls.length, 0);
});

test('an empty library is seeded with the starter meals and staples', async () => {
  db.loadLibrary.mockResolvedValue({ meals: [], staples: [] });
  await start(() => fakeAuthClient(session));
  assert.deepEqual(db.seedMeals.mock.calls, [['u1']]);
  assert.deepEqual(db.seedStaples.mock.calls, [['u1']]);
  assert.equal(state.meals.length, 1);
  assert.equal(state.staples.length, 1);
});

test('a sign-in event that arrives while the data is loading does not load or seed it twice', async () => {
  let release;
  db.loadLibrary.mockReturnValue(new Promise((r) => { release = r; }));
  const client = fakeAuthClient(session);
  const started = start(() => client);
  await vi.waitFor(() => assert.equal(db.loadLibrary.mock.calls.length, 1));
  client.emit('SIGNED_IN', session);
  release({ meals: [], staples: [] });
  await started;
  assert.equal(db.loadLibrary.mock.calls.length, 1);
  assert.equal(db.seedMeals.mock.calls.length, 1);
  assert.equal(state.phase, 'ready');
});

test('a sign-in event loads the data when the app was waiting on the sign-in screen', async () => {
  const client = fakeAuthClient();
  await start(() => client);
  client.emit('SIGNED_IN', session);
  await vi.waitFor(() => assert.equal(state.phase, 'ready'));
  assert.equal(state.session, session);
  assert.equal(state.week.id, 'w1');
});

test('a sign-in event on a running app does not reload over the week being edited', async () => {
  const client = fakeAuthClient(session);
  await start(() => client);
  state.week.budget = 3000;
  client.emit('SIGNED_IN', session);
  await Promise.resolve();
  assert.equal(db.loadLibrary.mock.calls.length, 1);
  assert.equal(state.week.budget, 3000);
});

test('signing out answers an open question and shows the sign-in screen', async () => {
  const client = fakeAuthClient(session);
  await start(() => client);
  const asked = confirmSheet({ title: 'Clear?', body: '', confirmLabel: 'Clear' });
  client.emit('SIGNED_OUT', null);
  assert.equal(await asked, false);
  assert.equal(state.confirm, null);
  assert.equal(state.phase, 'signin');
  assert.equal(state.session, null);
});

test('a failed load shows the error screen with the reason, and resync recovers and reads past weeks again', async () => {
  db.loadLibrary.mockRejectedValueOnce(new Error('offline'));
  await start(() => fakeAuthClient(session));
  assert.equal(state.phase, 'error');
  assert.equal(state.errorTitle, "Can't load");
  assert.equal(state.errorMsg, 'Something went wrong talking to Supabase: offline');

  state.history = [{ id: 'old' }];
  state.historyError = 'stale';
  state.saveStatus = 'error';
  await resync();
  assert.equal(state.phase, 'ready');
  assert.equal(state.history, null);
  assert.equal(state.historyError, '');
  assert.equal(state.saveStatus, 'saved');
});

test('a session check that fails shows the error screen instead of loading forever', async () => {
  const client = fakeAuthClient();
  client.auth.getSession = async () => { throw new Error('storage blocked'); };
  await start(() => client);
  assert.equal(state.phase, 'error');
  assert.equal(state.errorTitle, "Can't start");
  assert.equal(state.errorMsg, 'Could not start: storage blocked');
});

test('a Supabase client that cannot be built shows the error screen instead of loading forever', async () => {
  await start(() => { throw new Error('Invalid supabaseUrl'); });
  assert.equal(state.phase, 'error');
  assert.equal(state.errorTitle, "Can't start");
  assert.equal(state.errorMsg, 'Could not start: Invalid supabaseUrl');
});

test('loadData opened on the History address reads the saved weeks', async () => {
  location.hash = '#/history/2026-07-27';
  state.session = session;
  await loadData();
  assert.equal(state.historyDetail, '2026-07-27');
  await vi.waitFor(() => assert.equal(state.history?.length, 1));
});

test('showScreen answers an open question, closes both sheets and drops a picked-up meal', async () => {
  state.phase = 'ready';
  state.addOpen = true;
  state.editId = 'm1';
  state.editName = 'Ste';
  state.lifted = { slot: 'dinner', day: 'mon' };
  const asked = confirmSheet({ title: 'Clear?', body: '', confirmLabel: 'Clear' });
  location.hash = '#/week';
  showScreen();
  assert.equal(await asked, false);
  assert.equal(state.route, 'week');
  assert.equal(state.addOpen, false);
  assert.equal(state.editId, null);
  assert.equal(state.editName, '');
  assert.equal(state.lifted, null);
});

test('showScreen keeps the editor open while its save is still running', () => {
  state.editId = 'm1';
  state.editName = 'Ribeye';
  state.mealSaving = true;
  location.hash = '#/week';
  showScreen();
  assert.equal(state.editId, 'm1');
  assert.equal(state.editName, 'Ribeye');
});

test('a changed address switches the screen: back from an open past week to the list', async () => {
  location.hash = '#/history/2026-07-27';
  await start(() => fakeAuthClient(session));
  assert.equal(state.historyDetail, '2026-07-27');
  location.hash = '#/history';
  await vi.waitFor(() => assert.equal(state.historyDetail, null));
  assert.equal(state.route, 'history');
});

test('coming back online retries a failed save and gives broken photos another chance', async () => {
  await start(() => fakeAuthClient(session));
  state.meals[0].photoBroken = true;
  state.saveStatus = 'error';
  window.dispatchEvent(new Event('online'));
  assert.equal(db.saveWeek.mock.calls.length, 1);
  assert.equal('photoBroken' in state.meals[0], false);
});

test('a tab sent to the background sends a waiting save at once, and sends nothing when none is waiting', async () => {
  await start(() => fakeAuthClient(session));
  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(db.saveWeek.mock.calls.length, 0, 'nothing changed, so nothing is sent');
  scheduleSave();
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(db.saveWeek.mock.calls.length, 1);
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

test('signIn success stores the session, clears the error and the kept email, and loads the data', async () => {
  state.errorMsg = 'stale';
  state.signinEmail = 'typoed@example.com';   // left over from a failed attempt
  db.client = authClient({ data: { session }, error: null });
  assert.equal(await signIn('a@b.com', 'right'), true);
  assert.equal(state.session, session);
  assert.equal(state.errorMsg, '');
  assert.equal(state.signinEmail, '', 'a failed address must not pre-fill a future sign-in');
  assert.equal(state.phase, 'loading', 'the loading screen shows without waiting for a sign-in event');
  await vi.waitFor(() => assert.equal(state.phase, 'ready'));
  assert.equal(state.week.id, 'w1');
});
