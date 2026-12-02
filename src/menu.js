import { swapSlots } from './domain.js';
import { state, scheduleSave } from './store.svelte.js';

// Typed words become the day's lunch; an emptied box falls back to yesterday's dinner.
export function setLunch(dayKey, typed) {
  const day = state.week.days[dayKey];
  if (!day) return;
  const text = typed.trim();
  if (text) day.lunch = text;
  else delete day.lunch;
  scheduleSave();
}

// Tap a meal to pick it up, then tap another day in the same row to swap the two.
export function tapToSwap(slot, day) {
  const lift = state.lifted;
  if (!lift || lift.slot !== slot) {
    state.lifted = { slot, day };
  } else if (lift.day === day) {
    state.lifted = null;
  } else {
    state.week.days = swapSlots(state.week.days, slot, lift.day, day);
    state.lifted = null;
    scheduleSave();
  }
}
