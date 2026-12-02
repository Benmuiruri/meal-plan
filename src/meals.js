import { db } from './db.js';
import { KIND_FOR_TAB, fmtDate, mondayOf, reconcileDays, withCeiling } from './domain.js';
import { state, scheduleSave, confirmSheet, noticeSheet } from './store.svelte.js';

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
