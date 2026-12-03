import { db } from './db.js';
import { parseMoney, withCeiling } from './domain.js';
import { state, scheduleSave, confirmSheet, noticeSheet, lockOnUnknownWrite } from './store.svelte.js';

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
