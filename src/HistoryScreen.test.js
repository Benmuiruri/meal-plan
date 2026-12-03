// The History screen, through the rendered app. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { db } from './db.js';
import { state, settleConfirm } from './store.svelte.js';
import App from './App.svelte';

const savedWeek = (over) => ({
  id: 'w0', user_id: 'u1', week_start: '2026-07-27', budget: 1000, status: 'saved',
  picks: { mains: ['m1'], breakfasts: [], confirmed: true },
  days: { mon: { breakfast: null, dinner: 'm1' } },
  groceries: [{ id: 'g1', name: 'Eggs', price: 300 }],
  ...over,
});

beforeEach(() => {
  location.hash = '#/history';
  state.phase = 'ready';
  state.route = 'history';
  state.historyDetail = null;
  state.historyError = '';
  state.saveStatus = 'saved';
  state.addOpen = false;
  state.editId = null;
  state.meals = [{ id: 'm1', name: 'Steak', kind: 'main', archived: true }];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
    picks: { mains: [], breakfasts: [] }, days: {}, groceries: [],
  };
  state.history = [
    savedWeek(),
    savedWeek({ id: 'w-1', week_start: '2026-07-20', budget: null, groceries: [{ id: 'g2', name: 'Milk', price: 120 }] }),
  ];
  vi.spyOn(db, 'deleteWeek').mockResolvedValue();
});

afterEach(() => {
  settleConfirm(false); // no test leaves a question open
  vi.restoreAllMocks();
});

const totals = () => within(document.querySelector('.totals'));

test('the list shows each saved week with its date and what was spent, against the budget when there was one', () => {
  render(App);
  const rows = screen.getAllByRole('link', { name: /^Week of/ });
  assert.deepEqual(rows.map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
    ['Week of 27 Jul 2026 300 / 1,000', 'Week of 20 Jul 2026 120']);
  assert.equal(rows[0].getAttribute('href'), '#/history/2026-07-27');
});

test('the list says Loading until the weeks arrive, and says so when there are none', async () => {
  state.history = null;
  render(App);
  assert.ok(screen.getByText('Loading…'));
  state.history = [];
  assert.ok(await screen.findByText('No saved weeks yet — when a week is done, save it from the Summary tab.'));
});

test('a failed load says why, and Try again loads the weeks', async () => {
  state.history = null;
  state.historyError = "Couldn't load past weeks — check your connection.";
  vi.spyOn(db, 'listSavedWeeks').mockResolvedValue([savedWeek()]);
  render(App);
  assert.ok(screen.getByText("Couldn't load past weeks — check your connection."));
  assert.equal(screen.queryByText('Loading…'), null);
  await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  assert.ok(await screen.findByRole('link', { name: /Week of 27 Jul 2026/ }));
  assert.equal(screen.queryByRole('button', { name: 'Try again' }), null);
});

test('a failed load while a saved week\'s address is open says why, and Try again opens that week', async () => {
  state.history = null;
  state.historyDetail = '2026-07-27';
  state.historyError = "Couldn't load past weeks — check your connection.";
  vi.spyOn(db, 'listSavedWeeks').mockResolvedValue([savedWeek()]);
  render(App);
  assert.ok(screen.getByText("Couldn't load past weeks — check your connection."));
  assert.equal(screen.queryByText('Loading…'), null, 'Loading with no way out is the bug');
  await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  assert.ok(await screen.findByText('Week of 2026-07-27'));
});

test('an open week is a record: its meals, its numbered groceries, its own totals, and nothing to edit or save', () => {
  state.historyDetail = '2026-07-27';
  render(App);
  assert.equal(screen.getByRole('link', { name: '← All weeks' }).getAttribute('href'), '#/history');
  assert.ok(screen.getByText('Week of 2026-07-27'));
  // Monday's dinner and Tuesday's lunch
  assert.equal(screen.getAllByText('Steak').length, 2, 'an archived meal still has its name');
  assert.equal(document.querySelector('.shop-row').textContent.replace(/\s+/g, ' ').trim(), '1. Eggs 300');
  assert.ok(totals().getByText('KSh 300'));
  assert.ok(totals().getByText('KSh 700'), "remaining comes from that week's budget, not this week's");
  assert.equal(screen.queryByRole('button', { name: /Save this week/ }), null);
  assert.equal(document.querySelector('.screen input'), null);
});

test('going from one saved week to another shows the second week\'s numbers at once', async () => {
  state.historyDetail = '2026-07-27';
  render(App);
  state.history[1].budget = 5000;
  state.historyDetail = '2026-07-20';
  await tick();
  assert.ok(totals().getByText('KSh 4,880'), 'no counting from one week to the next');
});

test('an open week with no groceries says so, and a date with no saved week says that', async () => {
  state.history[0].groceries = [];
  state.historyDetail = '2026-07-27';
  render(App);
  assert.ok(screen.getByText('No groceries were listed.'));
  state.historyDetail = '1999-01-04';
  assert.ok(await screen.findByText('No saved week for that date.'));
  assert.ok(screen.getByRole('link', { name: '← All weeks' }));
  state.history = null;
  assert.ok(await screen.findByText('Loading…'));
});

test('Delete this week\'s record asks about the open week, and a yes deletes exactly that one', async () => {
  state.historyDetail = '2026-07-20';
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: "Delete this week's record" }));
  assert.ok(screen.getByText('Delete the week of 20 Jul 2026?'));
  await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await vi.waitFor(() => assert.deepEqual(state.history.map((w) => w.id), ['w0']));
  assert.deepEqual(db.deleteWeek.mock.calls, [['w-1']]);
});
