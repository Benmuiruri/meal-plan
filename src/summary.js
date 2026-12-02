import { currentMonday } from './domain.js';
import { state, confirmSheet, noticeSheet, performSaveWeek, saveWeekBusy } from './store.svelte.js';

export async function saveWeek() {
  if (saveWeekBusy()) return; // no question over a running save
  if (!(await confirmSheet({
    title: 'Save this week?',
    body: 'It moves to History and the next week starts fresh.',
    confirmLabel: 'Save week',
  }))) return;
  // the loading screen blocks edits: one typed mid-save would arm a
  // debounced save that fires into the just-frozen record
  state.phase = 'loading';
  state.loadingMsg = 'Saving the week…';
  const { outcome, error } = await performSaveWeek(currentMonday());
  // unreachable from this one caller; kept first so a second caller can
  // never clear the running save's loading screen
  if (outcome === 'busy') return;
  state.loadingMsg = '';
  if (outcome === 'save-unknown' || outcome === 'load-failed') {
    // editing must stop — Try again resyncs onto the truth either way
    state.phase = 'error';
    state.errorTitle = outcome === 'save-unknown' ? "Can't confirm" : "Can't load";
    state.errorMsg = outcome === 'save-unknown'
      ? "Couldn't confirm whether the week was saved. Tap Try again — the resync sorts it out either way."
      : 'The week was saved, but starting the next one failed. Tap Try again.';
    return;
  }
  state.phase = 'ready';
  if (outcome === 'done') {
    // hashchange can't be trusted (an equal hash fires no event), and
    // replaceState adds no history entry for a jump nobody navigated
    state.route = 'pick';
    state.historyDetail = null;
    history.replaceState(null, '', '#/pick');
  } else if (outcome === 'dirty') {
    // fact only, no advice — remediation lives with the chip and banner
    noticeSheet({
      title: 'Not saved',
      body: "The week wasn't saved — your latest changes haven't reached Supabase yet.",
    });
  } else if (outcome === 'save-failed') {
    noticeSheet({
      title: 'Save failed',
      body: `Couldn't save the week: ${error?.message ?? 'refused'}. Nothing was changed — try again.`,
    });
  }
}
