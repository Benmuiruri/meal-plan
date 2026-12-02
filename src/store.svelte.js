import { db, isServerRejection } from './db.js';
import { KIND_FOR_TAB, fmtDate, mondayOf, parseMoney, reconcileDays, withCeiling } from './domain.js';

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

// Starting a tab over. null is neither yes nor no: nothing was cleared, for
// a reason that was not your answer.
export async function clearPicks(tab) {
  const week = state.week;
  const count = week.picks[tab].length;
  if (!count) return null;
  const noun = KIND_FOR_TAB[tab];
  if (!(await confirmSheet({
    title: `Clear ${count} picked ${count === 1 ? noun : noun + 's'}?`,
    body: 'The days they filled go back to empty.',
    confirmLabel: 'Clear',
  }))) return false;
  // unreachable while the page stays inert under an open question and every
  // teardown answers it first — the error lock, Escape, a back gesture, a
  // sign-out. Kept because scheduleSave persists state.week, so a swap would
  // save a week this question never named.
  if (state.week !== week) {
    noticeSheet({
      title: 'The week moved on',
      body: 'It reloaded while you were deciding — nothing was cleared.',
    });
    return null;
  }
  week.picks[tab] = [];
  week.days = reconcileDays(week.picks, week.days);
  scheduleSave();
  return true;
}

// Repoint the draft to another Monday (any picked date snaps to its week's).
// A Monday already saved in History refuses — delete the record there first.
let weekPickInFlight = false;
export async function changeWeekStart(raw) {
  if (weekPickInFlight) return null;
  const week = state.week;
  // Only a real calendar date reaches the date maths. A degraded date input
  // is a plain text field: free prose parses to Invalid Date (RangeError in
  // mondayOf), and a shape-valid impossible day like 2026-02-30 silently
  // ROLLS OVER to March — the round-trip catches both.
  const t = Date.parse(raw + 'T00:00:00Z');
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== raw) return null;
  const monday = mondayOf(raw);
  if (monday === week.week_start) return null;
  weekPickInFlight = true;
  try {
    // the saved-week lookup reuses the History cache and seeds it in return
    const saved = state.history ?? await withCeiling(db.listSavedWeeks());
    if (state.week !== week) return null; // the week moved on mid-lookup
    state.history = saved;
    // loadHistory early-returns on a populated cache, so a stale failure
    // would stay painted over rows this lookup just proved loadable
    state.historyError = '';
    if (saved.some((s) => s.week_start === monday)) {
      noticeSheet({
        title: 'That week is already saved',
        body: `The week of ${fmtDate(monday)} is in History — delete it there first, then pick it again.`,
      });
      return false;
    }
    week.week_start = monday;
    scheduleSave();
    return true;
  } catch {
    noticeSheet({
      title: "Can't check that week",
      body: 'Saved weeks could not be looked up — check your connection and try again.',
    });
    return null;
  } finally {
    weekPickInFlight = false;
  }
}

// A timed-out write is abandoned, not cancelled — it may still land. Freeing
// the sheet would let a second write race it, so the app locks into a resync,
// which is the only thing that can tell what the server actually holds.
function lockOnUnknownWrite(err) {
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

// Gone for good, and off this week's list too. Saved weeks keep their own
// copy of each name and price, so History is untouched.
export async function removeStaple(id) {
  const staple = state.staples.find((s) => s.id === id);
  if (!staple || state.stapleSaving) return null;
  if (!(await confirmSheet({
    title: `Remove ${staple.name} from your staples?`,
    body: "It comes off this week's list too. You can add it again any time.",
    confirmLabel: 'Remove',
  }))) return false;
  state.stapleSaving = true;
  try {
    await withCeiling(db.deleteStaple(id));
    state.staples = state.staples.filter((s) => s.id !== id);
    state.week.groceries = state.week.groceries.filter((g) => g.stapleId !== id);
    scheduleSave();
    return true;
  } catch (err) {
    if (lockOnUnknownWrite(err)) return null;
    noticeSheet({
      title: "Couldn't remove it",
      body: `${staple.name} is still a staple: ${err.message ?? 'no connection'}`,
    });
    return null;
  } finally {
    state.stapleSaving = false;
  }
}

// Shared by Add an item and the load-time conversion: a known name (any case)
// ticks that staple, a price replaces this week's. Throws if a new staple fails.
async function tickByName(name, price) {
  name = name.trim();
  let staple = state.staples.find((s) => s.name.trim().toLowerCase() === name.toLowerCase());
  if (!staple) {
    const sort_order = Math.max(-1, ...state.staples.map((s) => s.sort_order)) + 1;
    staple = await withCeiling(db.addStaple(state.session.user.id, { name, sort_order }));
    state.staples.push(staple);
  }
  const row = state.week.groceries.find((g) => g.stapleId === staple.id);
  if (!row) {
    state.week.groceries.push({
      id: crypto.randomUUID(), stapleId: staple.id, name: staple.name,
      price: price ?? staple.last_price ?? null,
    });
  } else if (price !== null) {
    row.price = price;
  }
}

// Every added item is a staple.
export async function addGroceryItem(name, rawPrice) {
  name = name.trim();
  if (!name || state.stapleSaving) return null;
  state.stapleSaving = true;
  state.itemDraft = { name, price: rawPrice };
  try {
    await tickByName(name, parseMoney(rawPrice) ?? null);
  } catch (err) {
    if (lockOnUnknownWrite(err)) return null;
    noticeSheet({
      title: "Couldn't add it",
      body: `${name} wasn't saved: ${err.message ?? 'no connection'}`,
    });
    return null;
  } finally {
    state.stapleSaving = false;
  }
  state.itemDraft = null;
  scheduleSave();
  return true;
}

// A row with no live staple (an old one-off, or removed on the other phone) is
// invisible on Budget yet still counted, so it becomes a staple again.
export async function promoteOneOffs() {
  const live = new Set(state.staples.map((s) => s.id));
  const orphans = state.week.groceries.filter((g) => !live.has(g.stapleId));
  if (orphans.length === 0) return;
  state.week.groceries = state.week.groceries.filter((g) => live.has(g.stapleId));
  for (const g of orphans) await tickByName(g.name, g.price ?? null);
  scheduleSave();
}

export function reviveDeadImages() {
  let revived = false;
  for (const m of state.meals) {
    if (m.imageDead) { delete m.imageDead; revived = true; }
  }
  return revived;
}

let saveTimer = null;
let saveInFlight = false;

// Debounced 800ms, loud on failure.
export function scheduleSave() {
  state.saveStatus = 'saving';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 800);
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
