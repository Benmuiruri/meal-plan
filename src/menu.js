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
