// The Budget screen, through the rendered app. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { db } from './db.js';
import { state, flushSave, settleConfirm } from './store.svelte.js';
import App from './App.svelte';

beforeEach(() => {
  location.hash = '#/budget';
  state.phase = 'ready';
  state.route = 'budget';
  state.saveStatus = 'saved';
  state.addOpen = false;
  state.editId = null;
  state.stapleSaving = false;
  state.session = { user: { id: 'u1' } };
  state.meals = [];
  state.staples = [
    { id: 's1', name: 'Eggs', last_price: 100, sort_order: 0 },
    { id: 's2', name: 'Beans', last_price: 80, sort_order: 1 },
  ];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: 2500, status: 'draft',
    picks: { mains: [], breakfasts: [] }, days: {},
    groceries: [{ id: 'g1', stapleId: 's1', name: 'Eggs', price: 100 }],
  };
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
  vi.spyOn(db, 'addStaple').mockImplementation(async (userId, staple) => ({ id: 'new', last_price: null, ...staple }));
  vi.spyOn(db, 'deleteStaple').mockResolvedValue();
});

afterEach(async () => {
  vi.useRealTimers();
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
  vi.restoreAllMocks();
});

const budgetBox = () => screen.getByLabelText('To spend this week');
const row = (name) => screen.getByText(name).closest('.g-row');
const tick = (name) => within(row(name)).getByRole('checkbox');
const priceBox = (name) => within(row(name)).getByRole('spinbutton');
const totals = () => document.querySelector('.totals');
const addName = () => screen.getByPlaceholderText('Add an item');
const addPrice = () => screen.getByPlaceholderText('KSh');
const addButton = () => screen.getByRole('button', { name: 'Add' });

// a full hold, the way a finger does it: press, wait, lift — and the lift sends a tap
async function hold(el) {
  await fireEvent.pointerDown(el, { button: 0, isPrimary: true, clientX: 50, clientY: 50 });
  await vi.advanceTimersByTimeAsync(500);
  await fireEvent.pointerUp(el);
  await fireEvent.click(el);
}

test('the budget box shows the week\'s budget, and typing a new one moves Remaining and its colour', async () => {
  render(App);
  assert.equal(budgetBox().value, '2500');
  assert.ok(within(totals()).getByText('KSh 100'));
  assert.ok(within(totals()).getByText('KSh 2,400'));
  assert.equal(totals().dataset.tone, 'green');

  await fireEvent.input(budgetBox(), { target: { value: '50' } });
  assert.ok(await within(totals()).findByText('KSh -50'));
  assert.equal(totals().dataset.tone, 'red');

  await fireEvent.input(budgetBox(), { target: { value: '' } });
  assert.ok(await within(totals()).findByText('—'));
  assert.equal(totals().dataset.tone, 'plain');
});

test('a money box is not rewritten while it is being typed in', async () => {
  render(App);
  budgetBox().focus();
  // on the way to 2500.05: the amount is still 2500, but the box must keep its ".0"
  await fireEvent.input(budgetBox(), { target: { value: '2500.0' } });
  assert.equal(budgetBox().value, '2500.0');
  priceBox('Eggs').focus();
  await fireEvent.input(priceBox('Eggs'), { target: { value: '120.0' } });
  assert.equal(priceBox('Eggs').value, '120.0');
  assert.equal(state.week.groceries[0].price, 120);
});

test('every staple is a row: a ticked one has its price, an unticked one has a price box that is off', () => {
  render(App);
  assert.ok(screen.getByText('Hold a staple to remove it.'));
  assert.equal(tick('Eggs').checked, true);
  assert.equal(priceBox('Eggs').value, '100');
  assert.equal(priceBox('Eggs').disabled, false);
  assert.equal(tick('Beans').checked, false);
  assert.equal(priceBox('Beans').value, '');
  assert.equal(priceBox('Beans').disabled, true);
  // the style that stops a phone selecting the text during a hold hangs on this attribute
  assert.ok(row('Eggs').hasAttribute('data-staple'));
});

test('ticking a staple adds it at its last price, a typed price moves the total, and unticking takes it off', async () => {
  render(App);
  await fireEvent.click(tick('Beans'));
  assert.equal(priceBox('Beans').disabled, false);
  assert.equal(priceBox('Beans').value, '80');
  assert.ok(within(totals()).getByText('KSh 180'));

  await fireEvent.input(priceBox('Beans'), { target: { value: '95.5' } });
  assert.ok(within(totals()).getByText('KSh 195.5'));
  assert.ok(await within(totals()).findByText('KSh 2,304.5'));

  priceBox('Eggs').focus(); // a phone leaves the cursor where it was when a tick box is tapped
  await fireEvent.click(tick('Eggs'));
  assert.ok(within(totals()).getByText('KSh 95.5'));
  assert.equal(priceBox('Eggs').disabled, true);
  assert.equal(priceBox('Eggs').value, '');
});

test('holding a staple row asks before removing it; a hold on its price box asks nothing', async () => {
  vi.useFakeTimers();
  render(App);
  await hold(priceBox('Eggs'));
  assert.equal(screen.queryByRole('dialog'), null, 'holding a number box is how a phone pastes');
  assert.equal(await fireEvent.contextMenu(priceBox('Eggs')), true, 'and its own menu still opens');

  await hold(screen.getByText('Eggs'));
  assert.ok(screen.getByText('Remove Eggs from your staples?'));
  await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await vi.waitFor(() => assert.equal(screen.queryByText('Eggs'), null));
  assert.deepEqual(db.deleteStaple.mock.calls, [['s1']]);
  assert.ok(within(totals()).getByText('KSh 0'));
});

test('Add an item saves the name and price, ticks it, empties the form and puts the cursor back in the name box', async () => {
  render(App);
  await fireEvent.input(addName(), { target: { value: ' Milk ' } });
  await fireEvent.input(addPrice(), { target: { value: '150' } });
  assert.equal(await fireEvent.submit(addName().form), false, 'the page must not reload');
  await vi.waitFor(() => assert.equal(tick('Milk').checked, true));
  assert.equal(priceBox('Milk').value, '150');
  assert.equal(db.addStaple.mock.calls[0][1].name, 'Milk');
  assert.equal(addName().value, '');
  assert.equal(addPrice().value, '');
  assert.equal(document.activeElement, addName());
});

test('the Add button is off while a staple is saving, and a failed add keeps what was typed', async () => {
  let fail;
  db.addStaple.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  render(App);
  await fireEvent.input(addName(), { target: { value: 'Milk' } });
  await fireEvent.input(addPrice(), { target: { value: '150' } });
  await fireEvent.submit(addName().form);
  await vi.waitFor(() => assert.equal(addButton().disabled, true));

  fail(Object.assign(new Error('permission denied'), { code: '42501' }));
  assert.ok(await screen.findByText("Couldn't add it"));
  assert.equal(addName().value, 'Milk');
  assert.equal(addPrice().value, '150');
  assert.equal(addButton().disabled, false);
});
