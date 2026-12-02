import { parseMoney } from './domain.js';
import { state, scheduleSave } from './store.svelte.js';

export function setBudget(typed) {
  const amount = parseMoney(typed);
  if (amount === undefined) return;
  state.week.budget = amount;
  scheduleSave();
}

export function setPrice(rowId, typed) {
  const amount = parseMoney(typed);
  if (amount === undefined) return;
  const row = state.week.groceries.find((g) => g.id === rowId);
  if (!row) return;
  row.price = amount;
  scheduleSave();
}

export function selectStaple(stapleId, selected) {
  const staple = state.staples.find((s) => s.id === stapleId);
  if (!staple) return;
  if (selected) {
    state.week.groceries.push({
      id: crypto.randomUUID(), stapleId: staple.id, name: staple.name,
      price: staple.last_price,
    });
  } else {
    state.week.groceries = state.week.groceries.filter((g) => g.stapleId !== staple.id);
  }
  scheduleSave();
}
