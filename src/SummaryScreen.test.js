// The Summary screen, through the rendered app. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { db } from './db.js';
import { state, flushSave, settleConfirm } from './store.svelte.js';
import App from './App.svelte';

const SAVE = 'Save this week & start the next';

beforeEach(() => {
  location.hash = '#/summary';
  state.phase = 'ready';
  state.route = 'summary';
  state.saveStatus = 'saved';
  state.addOpen = false;
  state.editId = null;
  state.session = { user: { id: 'u1' } };
  state.meals = [
    { id: 'm1', name: 'Steak', kind: 'main', archived: false },
    { id: 'm2', name: 'Matoke', kind: 'main', archived: false },
    { id: 'b1', name: 'Mandazi', kind: 'breakfast', archived: false },
  ];
  state.staples = [];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: 2500, status: 'draft',
    picks: { mains: ['m1', 'm2'], breakfasts: ['b1'], confirmed: true },
    days: {
      mon: { breakfast: 'b1', dinner: 'm1' },
      tue: { breakfast: null, dinner: 'm2' },
      wed: { breakfast: null, dinner: null, lunch: 'Out for lunch' },
      thu: { breakfast: null, dinner: null },
      fri: { breakfast: null, dinner: null },
      sat: { breakfast: null, dinner: null },
      sun: { breakfast: null, dinner: null },
    },
    groceries: [
      { id: 'g1', stapleId: 's1', name: 'Eggs', price: 300 },
      { id: 'g2', stapleId: 's2', name: 'Milk', price: 1250.5 },
    ],
  };
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
});

afterEach(async () => {
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
  vi.restoreAllMocks();
});

const dayLines = (short) => [...screen.getByText(short).closest('.sum-day').querySelectorAll('.m-line')]
  .map((line) => line.textContent.trim());

test('before the menu is ready the screen says so, and offers no week and no Save button', () => {
  state.week.picks = { mains: ['m1'], breakfasts: [] };
  state.week.groceries = [];
  render(App);
  assert.ok(screen.getByText('No menu yet — pick meals on the Choose meals tab, then save your menu from the Menu tab.'));
  assert.ok(screen.getByText('Nothing on the list yet — tick staples on the Budget tab.'));
  assert.equal(document.querySelector('.sum-day'), null);
  assert.equal(screen.queryByRole('button', { name: SAVE }), null, 'a barely-started week cannot be saved');
});

test('a ready menu shows every day\'s breakfast and dinner, and a lunch only where there is one', () => {
  render(App);
  assert.ok(screen.getByText('Week of 2026-08-03'));
  assert.deepEqual(dayLines('MON'), ['BMandazi', 'DSteak']);
  assert.deepEqual(dayLines('TUE'), ['B—', 'DMatoke', 'LSteak'], "lunch is yesterday's dinner");
  assert.deepEqual(dayLines('WED'), ['B—', 'D—', 'LOut for lunch'], 'typed words win');
  assert.deepEqual(dayLines('THU'), ['B—', 'D—']);
  assert.equal(document.querySelectorAll('.sum-day').length, 7);
});

test('the grocery list is numbered in list order, with each price, and the totals bar adds them up', () => {
  render(App);
  const rows = [...document.querySelectorAll('.shop-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim());
  assert.deepEqual(rows, ['1. Eggs 300', '2. Milk 1,250.5']);
  assert.ok(within(document.querySelector('.totals')).getByText('KSh 1,550.5'));
  assert.ok(within(document.querySelector('.totals')).getByText('KSh 949.5'));
});

test('Save this week asks first, and Cancel changes nothing', async () => {
  vi.spyOn(db, 'markWeekSaved').mockResolvedValue();
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: SAVE }));
  assert.ok(screen.getByText('Save this week?'));
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  assert.equal(db.markWeekSaved.mock.calls.length, 0);
  assert.ok(screen.getByRole('button', { name: SAVE }));
});
