import { db } from './db.js';
import { fmtDate, withCeiling } from './domain.js';
import { state, confirmSheet, noticeSheet, lockOnUnknownWrite } from './store.svelte.js';

let weekDeleteInFlight = false;
export async function deleteWeek(weekId) {
  const week = state.history?.find((w) => w.id === weekId);
  if (!week || weekDeleteInFlight) return;
  if (!(await confirmSheet({
    title: `Delete the week of ${fmtDate(week.week_start)}?`,
    body: "There's no undo.",
    confirmLabel: 'Delete',
  }))) return;
  weekDeleteInFlight = true;
  try {
    await withCeiling(db.deleteWeek(week.id));
    state.history = state.history.filter((w) => w.id !== week.id);
    // closed here too: the address changes a moment later, and the gap would show "No saved week"
    state.historyDetail = null;
    location.hash = '#/history'; // back from the open week to the list
  } catch (err) {
    if (lockOnUnknownWrite(err)) return; // deleteWeek is idempotent — the resync's re-read is safe
    noticeSheet({
      title: 'Delete failed',
      body: `Couldn't delete: ${err.message ?? 'no connection'}`,
    });
  } finally {
    weekDeleteInFlight = false;
  }
}

// Saved weeks load on the first History visit and stay cached until a
// saved week empties the cache (state.history = null).
let historyInFlight = false;
export async function loadHistory() {
  if (historyInFlight || state.history) return;
  historyInFlight = true;
  try {
    state.history = await db.listSavedWeeks();
    state.historyError = '';
  } catch (err) {
    state.historyError = err?.message
      ? `Couldn't load past weeks: ${err.message}`
      : "Couldn't load past weeks — check your connection.";
  } finally {
    historyInFlight = false;
  }
}

export function retryHistory() {
  state.historyError = '';
  return loadHistory();
}
