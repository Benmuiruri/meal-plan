// The Menu screen, through the rendered app. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { db } from './db.js';
import { state, flushSave, settleConfirm } from './store.svelte.js';
import App from './App.svelte';

beforeEach(() => {
  location.hash = '#/week';
  state.phase = 'ready';
  state.route = 'week';
  state.saveStatus = 'saved';
  state.lifted = null;
  state.addOpen = false;
  state.editId = null;
  state.meals = [
    { id: 'm1', name: 'Steak', kind: 'main', archived: false },
    { id: 'm2', name: 'Matoke', kind: 'main', archived: false },
    { id: 'b1', name: 'Mandazi', kind: 'breakfast', archived: false },
  ];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
    picks: { mains: ['m1', 'm2'], breakfasts: ['b1'], confirmed: true },
    days: {
      mon: { breakfast: 'b1', dinner: 'm1' },
      tue: { breakfast: null, dinner: 'm2' },
      wed: { breakfast: null, dinner: null },
      thu: { breakfast: null, dinner: null },
      fri: { breakfast: null, dinner: null },
      sat: { breakfast: null, dinner: null },
      sun: { breakfast: null, dinner: null },
    },
    groceries: [],
  };
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
});

afterEach(async () => {
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
  vi.restoreAllMocks();
});

const dayRow = (name) => within(screen.getByText(name).closest('.board-day'));
const breakfast = (day) => dayRow(day).getByRole('button', { name: /^Breakfast/ });
const dinner = (day) => dayRow(day).getByRole('button', { name: /^Tonight/ });
const lunchBox = (day) => screen.getByLabelText(`${day}'s lunch`);

test('before the menu is saved the screen counts the picks and lists them in the order they were picked', () => {
  state.week.picks = { mains: ['m2', 'm1'], breakfasts: [] };
  render(App);
  assert.ok(screen.getByText('Choose 7 mains and 7 breakfasts to build your menu.'));
  assert.ok(screen.getByText('Mains 2/7 · Breakfasts 0/7'));
  assert.deepEqual(screen.getAllByRole('listitem').map((li) => li.textContent), ['Matoke', 'Steak']);
  assert.ok(screen.getByText('Mains'));
  assert.equal(screen.queryByText('Breakfasts'), null, 'no heading over an empty list');
  assert.equal(screen.queryByText("This week's menu"), null);
});

test('Save menu is offered once something is picked, asks first, and a yes opens the board', async () => {
  state.week.picks = { mains: [], breakfasts: [] };
  render(App);
  assert.equal(screen.queryByRole('button', { name: 'Save menu' }), null, 'nothing picked, nothing to save');

  state.week.picks = { mains: ['m1'], breakfasts: [] };
  await fireEvent.click(await screen.findByRole('button', { name: 'Save menu' }));
  assert.ok(screen.getByText('Save the menu?'));
  assert.equal(screen.queryByText("This week's menu"), null, 'not saved before the answer');

  await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save menu' }));
  assert.ok(await screen.findByText("This week's menu"));
  assert.equal(state.week.picks.confirmed, true);
});

test('the board shows each day\'s breakfast and dinner, and a dash where a day is open', () => {
  render(App);
  assert.equal(breakfast('Monday').textContent.trim(), 'BreakfastMandazi');
  assert.equal(dinner('Monday').textContent.trim(), 'TonightSteak');
  assert.equal(breakfast('Tuesday').textContent.trim(), 'Breakfast—');
  assert.equal(dinner('Sunday').textContent.trim(), 'Tonight—');
});

test('a lunch box offers yesterday\'s dinner, takes typed words, and goes back when emptied', async () => {
  state.week.days.wed.lunch = 'Leftover rice';
  render(App);
  assert.equal(lunchBox('Monday').placeholder, 'Add a lunch');
  assert.equal(lunchBox('Tuesday').placeholder, "Steak — from Monday's pot");
  assert.equal(lunchBox('Thursday').placeholder, 'Add a lunch');
  assert.equal(lunchBox('Tuesday').value, '');
  assert.equal(lunchBox('Wednesday').value, 'Leftover rice', 'a lunch typed earlier is still in its box');

  await fireEvent.change(lunchBox('Tuesday'), { target: { value: '   ' } });
  assert.equal(lunchBox('Tuesday').value, '', 'spaces alone are not a lunch');

  await fireEvent.change(lunchBox('Tuesday'), { target: { value: '  Githeri ' } });
  assert.equal(state.week.days.tue.lunch, 'Githeri');
  assert.equal(lunchBox('Tuesday').value, 'Githeri', 'the box shows what was kept');

  await fireEvent.change(lunchBox('Tuesday'), { target: { value: '' } });
  assert.equal(lunchBox('Tuesday').placeholder, "Steak — from Monday's pot");
});

test('tapping a dinner picks it up and says so; tapping another day\'s dinner swaps them, and the lunches follow', async () => {
  render(App);
  assert.equal(document.querySelector('.swap-hint'), null);

  await fireEvent.click(dinner('Monday'));
  assert.ok(dinner('Monday').classList.contains('is-lifted'));
  assert.ok(!dinner('Tuesday').classList.contains('is-lifted'));
  assert.ok(!breakfast('Monday').classList.contains('is-lifted'), 'only the tapped row');
  assert.match(document.querySelector('.swap-hint').textContent.replace(/\s+/g, ' ').trim(),
    /^Trading Monday's dinner — tap another dinner to swap, or tap it again to cancel\. Lunches follow automatically\.$/);

  await fireEvent.click(dinner('Tuesday'));
  assert.equal(dinner('Monday').textContent.trim(), 'TonightMatoke');
  assert.equal(dinner('Tuesday').textContent.trim(), 'TonightSteak');
  assert.equal(lunchBox('Tuesday').placeholder, "Matoke — from Monday's pot");
  assert.equal(document.querySelector('.swap-hint'), null);
  assert.ok(!dinner('Tuesday').classList.contains('is-lifted'));
});

test('a picked-up breakfast gets its own hint, with no word about lunches', async () => {
  render(App);
  await fireEvent.click(breakfast('Monday'));
  assert.equal(document.querySelector('.swap-hint').textContent.replace(/\s+/g, ' ').trim(),
    "Trading Monday's breakfast — tap another breakfast to swap, or tap it again to cancel.");
});
