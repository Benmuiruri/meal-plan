// Budget-screen actions. Run with: npm test

import { test, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { state, flushSave } from './store.svelte.js';
import { setBudget, setPrice, selectStaple } from './budget.js';
import { fakeWeeksClient } from './test-fakes.js';

beforeEach(() => {
  state.saveStatus = 'saved';
  state.staples = [{ id: 's1', name: 'Eggs', last_price: 100 }, { id: 's2', name: 'Beans', last_price: null }];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: 2500, status: 'draft',
    picks: { mains: [], breakfasts: [] }, days: {},
    groceries: [{ id: 'g1', stapleId: 's1', name: 'Eggs', price: 100 }],
  };
  db.client = fakeWeeksClient();
});

afterEach(flushSave); // no test leaves a save timer running into the next

test('setBudget takes a typed amount and saves, and ignores text that is not money', () => {
  setBudget('abc');
  assert.equal(state.week.budget, 2500);
  assert.equal(state.saveStatus, 'saved', 'nothing changed, so nothing is saved');
  setBudget('3000');
  assert.equal(state.week.budget, 3000);
  assert.equal(state.saveStatus, 'saving');
});

test('setPrice prices the named row and saves, and ignores text that is not money', () => {
  state.week.groceries.push({ id: 'g2', stapleId: 's2', name: 'Beans', price: null });
  setPrice('g2', '-5');
  assert.equal(state.week.groceries[1].price, null);
  assert.equal(state.saveStatus, 'saved', 'nothing changed, so nothing is saved');
  setPrice('g2', '80');
  assert.deepEqual(state.week.groceries.map((g) => g.price), [100, 80]);
  assert.equal(state.saveStatus, 'saving');
});

test('selectStaple adds the staple at its remembered price and saves', () => {
  selectStaple('s2', true);
  const added = state.week.groceries[1];
  assert.deepEqual({ ...added, id: null }, { id: null, stapleId: 's2', name: 'Beans', price: null });
  assert.ok(added.id, 'each row gets its own id');
  assert.equal(state.saveStatus, 'saving');
});

test('unselecting a staple takes it off the list and saves', () => {
  selectStaple('s1', false);
  assert.deepEqual(state.week.groceries, []);
  assert.equal(state.saveStatus, 'saving');
});
