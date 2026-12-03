import { db } from './db.js';
import { currentMonday, currentRoute } from './domain.js';
import { state, settleConfirm, flushSave, flushQueuedSave } from './store.svelte.js';
import { promoteOneOffs } from './budget.js';
import { loadHistory } from './history.js';
import { retryBrokenPhotos } from './meals.js';

export function showScreen() {
  settleConfirm(false); // back answers the question — an open one would strand the flow awaiting it
  const { route, detail } = currentRoute();
  state.route = route;
  state.historyDetail = detail;
  state.lifted = null;
  state.addOpen = false;
  // an editor whose save is running keeps its sheet: closing it here would
  // hide the failure message
  if (!state.mealSaving) {
    state.editId = null;
    state.editName = '';
  }
  if (route === 'history') loadHistory();
}

let watching = false;
function watchBrowser() {
  if (watching) return;
  watching = true;
  window.addEventListener('hashchange', showScreen);
  window.addEventListener('online', () => {
    if (state.saveStatus === 'error') flushSave();
    retryBrokenPhotos();
  });
  // on backgrounding, while the page is still alive to complete the request —
  // waiting for unload hands the browser a request it is free to kill
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushQueuedSave();
  });
}

let loadingData = false;
export async function loadData() {
  // the session check and a SIGNED_IN event can both ask for this on one
  // page load — running twice would seed the library twice
  if (loadingData) return;
  loadingData = true;
  try {
    let { meals, staples } = await db.loadLibrary();
    if (meals.length === 0) meals = await db.seedMeals(state.session.user.id);
    if (staples.length === 0) staples = await db.seedStaples(state.session.user.id);
    const week = await db.loadActiveWeek(state.session.user.id, currentMonday());

    state.meals = meals;
    state.staples = staples;
    state.week = week;
    state.history = null;    // a resync must re-read past weeks too
    state.historyError = ''; // and not leave a stale failure painted over them
    state.saveStatus = 'saved';
    await promoteOneOffs();
    state.phase = 'ready';
    const { route, detail } = currentRoute();
    state.route = route;
    state.historyDetail = detail;
    if (route === 'history') loadHistory();
  } catch (err) {
    state.phase = 'error';
    state.errorTitle = "Can't load";
    state.errorMsg = err?.message
      ? `Something went wrong talking to Supabase: ${err.message}`
      : 'Could not reach Supabase — check your connection and try again.';
  } finally {
    loadingData = false;
  }
}

// the error screen's Try again
export const resync = loadData;

// `makeClient` builds the Supabase client; pass nothing when the address and key are not set.
export async function start(makeClient) {
  watchBrowser();
  if (!makeClient) {
    state.phase = 'config';
    return;
  }
  try {
    // built in here: a malformed address or an empty key makes the library throw
    const client = makeClient();
    db.client = client;
    client.auth.onAuthStateChange((event, session) => {
      state.session = session;
      if (event === 'SIGNED_IN' && state.phase !== 'ready') loadData();
      if (event === 'SIGNED_OUT') {
        // signing out answers the question — one left open outlives the
        // session and shows over a new week
        settleConfirm(false);
        state.phase = 'signin';
      }
    });
    const { data: { session } } = await client.auth.getSession();
    state.session = session;
    if (session) await loadData();
    else if (state.phase === 'loading') state.phase = 'signin';
  } catch (err) {
    // without this a failed session check would leave the loading screen up forever
    state.phase = 'error';
    state.errorTitle = "Can't start";
    state.errorMsg = err?.message
      ? `Could not start: ${err.message}`
      : 'Could not start — check your connection and try again.';
  }
}

// Sign in with the shared household credentials, then load the data.
export async function signIn(email, password) {
  const { data, error } = await db.client.auth.signInWithPassword({ email, password });
  if (error) {
    state.signinEmail = email; // kept, so only the password needs retyping
    // key on the stable error code, with the message as a fallback for older responses
    state.errorMsg = (error.code === 'invalid_credentials' || error.message === 'Invalid login credentials')
      ? 'Wrong email or password.'
      : error.message;
    return false;
  }
  state.errorMsg = '';
  state.signinEmail = ''; // never pre-fill a future sign-in with a failed address
  state.session = data.session;
  // not left to the SIGNED_IN event: a stalled one would strand the loading screen
  state.phase = 'loading';
  loadData();
  return true;
}
