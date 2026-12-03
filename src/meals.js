import { db, isServerRejection } from './db.js';
import { KIND_FOR_TAB, PICK_TARGET, TINTS, fmtDate, mondayOf, reconcileDays, withCeiling } from './domain.js';
import { resizeImage } from './image.js';
import {
  state, scheduleSave, confirmSheet, noticeSheet, lockOnUnknownWrite,
} from './store.svelte.js';

const mealById = (id) => state.meals.find((m) => m.id === id);
// a dash stands for an open slot, or a meal that is gone
export const mealName = (id) => mealById(id)?.name ?? '—';

export function togglePick(mealId) {
  const list = state.week.picks[state.pickTab];
  const at = list.indexOf(mealId);
  if (at >= 0) list.splice(at, 1);
  else if (list.length < PICK_TARGET) list.push(mealId);
  else {
    noticeSheet({
      title: `${PICK_TARGET} meals already selected`,
      body: 'Unpick one first to make room for this one.',
    });
    return;
  }
  state.week.days = reconcileDays(state.week.picks, state.week.days);
  scheduleSave();
}

export function setPickTab(tab) {
  state.pickTab = tab;
}

export async function saveMenu() {
  const { mains, breakfasts } = state.week.picks;
  if (!(await confirmSheet({
    title: 'Save the menu?',
    body: `${mains.length} main${mains.length === 1 ? '' : 's'} and ${breakfasts.length} breakfast${breakfasts.length === 1 ? '' : 's'} so far — days without a meal stay open for leftovers.`,
    confirmLabel: 'Save menu',
  }))) return;
  state.week.picks.confirmed = true;
  scheduleSave();
}

export function openAddSheet() {
  state.addOpen = true;
  state.addName = '';
  state.errorMsg = '';
}

function clearAddSheet() {
  state.addOpen = false;
  state.addName = '';
  state.errorMsg = '';
}

function clearEditSheet() {
  state.editId = null;
  state.editName = '';
  state.errorMsg = '';
}

// no dismissing a sheet whose write is in flight
export function closeAddSheet() {
  if (!state.mealSaving) clearAddSheet();
}

export function openEditSheet(mealId) {
  const meal = mealById(mealId);
  if (!meal || state.mealSaving) return; // no opening the editor over a meal write in flight
  state.editId = mealId;
  state.editName = meal.name;
  state.addOpen = false;
  state.errorMsg = '';
}

export function closeEditSheet() {
  if (!state.mealSaving) clearEditSheet();
}

// Resize and upload as one step, so a ceiling covers the decode too — on a
// phone the decode and canvas encode are the slowest part of adding a photo.
const uploadPhoto = async (file) => db.uploadMealImage(await resizeImage(file));

// A fresh upload is removed only on a server rejection (the write provably
// never landed); after a network unknown a live row may point at it.
function reclaimPhoto(photoUrl, err) {
  if (!photoUrl) return;
  if (isServerRejection(err)) {
    db.removeMealImage(photoUrl).catch((e) => console.warn('meal image orphaned:', photoUrl, e));
  } else {
    console.info('meal image kept, write outcome unknown:', photoUrl);
  }
}

export async function addMeal(typedName, file) {
  const name = typedName.trim();
  if (!name || state.mealSaving) return;
  state.mealSaving = true;
  let image_url = null;
  try {
    const kind = KIND_FOR_TAB[state.pickTab];
    const tint = TINTS[state.meals.length % TINTS.length];
    if (file) image_url = await withCeiling(uploadPhoto(file));
    const meal = await withCeiling(db.addMeal(state.session.user.id, { name, kind, image_url, tint }));
    state.meals.push(meal);
    clearAddSheet();
  } catch (err) {
    reclaimPhoto(image_url, err);
    if (lockOnUnknownWrite(err)) return;
    state.addName = name; // the file box can't be refilled, but the name can
    state.errorMsg = `Couldn't save: ${err.message ?? 'no connection'}`;
  } finally {
    state.mealSaving = false;
  }
}

export async function editMeal(typedName, file) {
  const meal = mealById(state.editId);
  const name = typedName.trim();
  if (!meal || !name || state.mealSaving) return;
  state.mealSaving = true;
  let uploaded = null;
  try {
    if (file) uploaded = await withCeiling(uploadPhoto(file));
    const fields = uploaded ? { name, image_url: uploaded } : { name };
    const row = await withCeiling(db.updateMeal(meal.id, fields));
    if (uploaded) delete meal.photoBroken; // a fresh address deserves a fresh chance
    Object.assign(meal, row); // in place — picks and cards point at this object
    clearEditSheet();
  } catch (err) {
    // only the fresh upload: the replaced photo is never touched — seed meals share storage objects
    reclaimPhoto(uploaded, err);
    if (lockOnUnknownWrite(err)) return;
    state.editName = name;
    state.errorMsg = `Couldn't save: ${err.message ?? 'no connection'}`;
  } finally {
    state.mealSaving = false;
  }
}

export async function archiveMeal() {
  const meal = mealById(state.editId);
  if (!meal || state.mealSaving) return;
  if (state.week.picks.mains.includes(meal.id) || state.week.picks.breakfasts.includes(meal.id)) {
    state.errorMsg = "It's on this week's menu — unpick it first, then archive.";
    return;
  }
  if (!(await confirmSheet({
    title: `Archive ${meal.name}?`,
    body: 'It leaves the picking grid but keeps its place in past weeks.',
    confirmLabel: 'Archive',
  }))) return;
  state.mealSaving = true;
  try {
    const row = await withCeiling(db.updateMeal(meal.id, { archived: true }));
    Object.assign(meal, row);
    clearEditSheet();
  } catch (err) {
    if (lockOnUnknownWrite(err)) return;
    state.errorMsg = `Couldn't archive: ${err.message ?? 'no connection'}`;
  } finally {
    state.mealSaving = false;
  }
}

// Shares the edit sheet's one-at-a-time rule: an ungated restore would race
// a Save on the same meal.
export async function restoreMeal(mealId) {
  const meal = mealById(mealId);
  if (!meal || state.mealSaving) return;
  state.mealSaving = true;
  try {
    const row = await withCeiling(db.updateMeal(meal.id, { archived: false }));
    Object.assign(meal, row);
    state.errorMsg = ''; // a stale save failure must not outlive the restore that followed it
  } catch (err) {
    if (lockOnUnknownWrite(err)) return;
    noticeSheet({
      title: 'Restore failed',
      body: `Couldn't restore: ${err.message ?? 'no connection'}`,
    });
  } finally {
    state.mealSaving = false;
  }
}

export function hideBrokenPhoto(mealId) {
  const meal = mealById(mealId);
  if (meal) meal.photoBroken = true;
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

export function retryBrokenPhotos() {
  let revived = false;
  for (const m of state.meals) {
    if (m.photoBroken) { delete m.photoBroken; revived = true; }
  }
  return revived;
}
