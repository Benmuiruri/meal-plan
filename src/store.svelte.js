import { db, isServerRejection } from './db.js';

class AppState {
  phase = $state('loading');   // loading | config | signin | ready | error
  loadingMsg = $state('');     // the loading gate's words when it isn't a cold boot
  errorTitle = $state('');     // every error site names its own heading
  errorMsg = $state('');
  signinEmail = $state('');    // survives a failed attempt so only the password is retyped
  // replaced whole, never edited — kept exactly as Supabase handed it over
  session = $state.raw(null);
  meals = $state([]);
  staples = $state([]);
  week = $state(null);
  route = $state('pick');
  pickTab = $state('mains');   // mains | breakfasts
  lifted = $state(null);       // { slot: 'dinner'|'breakfast', day: 'mon' }
  addOpen = $state(false);
  addName = $state('');        // survives a failed add so only the photo needs re-picking
  editId = $state(null);       // meal under edit (opened by a long-press), or null
  editName = $state('');       // survives a failed edit the way addName does
  history = $state(null);      // saved weeks, newest first; null until first visit loads them
  historyError = $state('');
  historyDetail = $state(null); // week_start of the open read-only week, from the hash
  saveStatus = $state('saved');       // saved | saving | error
  saveErrorPermanent = $state(false); // error subtype: permanent failures get Reload, not Retry
  confirm = $state(null);             // the open question: { title, body, confirmLabel, resolve }
  itemDraft = $state(null);           // { name, price } typed into Add an item — survives a failed save
  stapleSaving = $state(false);       // one staple write at a time — an add and a remove never race
  mealSaving = $state(false);         // one meal write at a time, from either sheet or a Restore button
}
export const state = new AppState();

// Sign in with the shared household credentials. Loading the data stays with the caller.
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
  return true;
}

// The native confirm dialog's replacement. Resolves true only from the
// Confirm button; Cancel, the backdrop, Escape, a back gesture and the
// unknown-write lock all settle false — an unanswered question would
// strand the flow awaiting it.
export function confirmSheet({ title, body, confirmLabel }) {
  return new Promise((resolve) => {
    settleConfirm(false); // one question at a time: a clobbered ask must resolve, not dangle
    state.confirm = { title, body, confirmLabel, resolve };
  });
}

export function settleConfirm(answer) {
  const open = state.confirm;
  if (!open) return; // already answered — a late teardown must not re-resolve
  state.confirm = null; // cleared before resolve, so the resuming flow renders no stale sheet
  open.resolve(answer);
}

// The confirm's one-button sibling: nothing to decide, so Okay, the backdrop,
// Escape and back all just dismiss it — the answer is never read.
export function noticeSheet({ title, body }) {
  return new Promise((resolve) => {
    settleConfirm(false); // same slot, same rule: one question at a time
    state.confirm = { title, body, confirmLabel: 'Okay', notice: true, resolve };
  });
}

// A timed-out write is abandoned, not cancelled — it may still land. Freeing
// the sheet would let a second write race it, so the app locks into a resync,
// which is the only thing that can tell what the server actually holds.
export function lockOnUnknownWrite(err) {
  if (!err?.timedOut) return false;
  settleConfirm(false); // the error screen replaces any open question — answer it, don't strand its flow
  state.editId = null;
  state.editName = '';
  state.addOpen = false;
  state.addName = '';
  state.phase = 'error';
  state.errorTitle = "Can't confirm";
  state.errorMsg = "Couldn't tell whether that change landed — it took too long to answer. Tap Try again to read the truth from Supabase.";
  return true;
}

let saveTimer = null;
let saveInFlight = false;

// Debounced 800ms, loud on failure.
export function scheduleSave() {
  state.saveStatus = 'saving';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 800);
}

// Sends the waiting save now, if there is one.
export function flushQueuedSave() {
  if (saveTimer) flushSave();
}

export async function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!state.week) return;
  // Strictly serialized: concurrent saves can land out of order server-side
  // and stamp "Saved" while newer edits are still airborne.
  if (saveInFlight) {
    saveTimer = setTimeout(flushSave, 200);
    return;
  }
  saveInFlight = true;
  try {
    await db.saveWeek(state.week);
    if (!saveTimer) state.saveStatus = 'saved';
  } catch (err) {
    // no silent failure: keep the edits in memory and surface the banner —
    // transient failures offer Retry, permanent ones an honest Reload
    state.saveErrorPermanent = !!err?.permanent;
    state.saveStatus = 'error';
  } finally {
    saveInFlight = false;
    // edits queued while hidden: don't trust a throttled background timer —
    // send now, while the page is still alive to complete the request
    if (saveTimer && document.visibilityState === 'hidden') flushSave();
  }
}

// Freezing the week as one guarded flow; the caller owns dialogs/navigation.
// Outcomes: busy | dirty (sync not clean) | save-failed (flip provably didn't
// land, retryable) | save-unknown (transport: only a resync knows — lock the
// UI into it) | load-failed (frozen, next draft failed — lock) | done.
let saveWeekInFlight = false;
export const saveWeekBusy = () => saveWeekInFlight;
export async function performSaveWeek(todayMonday, waitCeilingMs = 15000) {
  if (saveWeekInFlight) return { outcome: 'busy' };
  saveWeekInFlight = true;
  try {
    await flushSave();
    // wait out a re-queued flush rather than misread 'saving' as failure —
    // bounded, so a hung request exits as dirty instead of latching the flow
    const deadline = Date.now() + waitCeilingMs;
    while (state.saveStatus === 'saving' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (state.saveStatus === 'saving') {
      // ceiling elapsed, request still in flight: stop the chip reading
      // "Saving" forever; the failure class stays as last actually observed
      state.saveStatus = 'error';
    }
    if (state.saveStatus !== 'saved') return { outcome: 'dirty' };
    try {
      await db.markWeekSaved(state.week.id);
    } catch (err) {
      // a coded rejection or a provably-vanished row means nothing flipped —
      // retrying is honest advice. Anything else is unknowable.
      return {
        outcome: (err?.weekRowGone || isServerRejection(err)) ? 'save-failed' : 'save-unknown',
        error: err,
      };
    }
    state.week.status = 'saved';
    state.history = null; // the cached list no longer has the newest week
    try {
      state.week = await db.loadActiveWeek(state.session.user.id, todayMonday);
    } catch (err) {
      return { outcome: 'load-failed', error: err };
    }
    state.lifted = null;
    return { outcome: 'done' };
  } finally {
    saveWeekInFlight = false;
  }
}
