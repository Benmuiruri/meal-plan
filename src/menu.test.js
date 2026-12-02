// Menu-screen actions. Run with: npm test

import { test, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { state, flushSave } from './store.svelte.js';
import { setLunch, tapToSwap } from './menu.js';
import { fakeWeeksClient } from './test-fakes.js';

beforeEach(() => {
  state.saveStatus = 'saved';
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
    picks: { mains: ['m1'], breakfasts: [] },
    days: { mon: { breakfast: null, dinner: 'm1' }, tue: { breakfast: null, dinner: null } },
    groceries: [],
  };
  db.client = fakeWeeksClient();
});

afterEach(flushSave);

test('setLunch trims typed words into the day and saves', () => {
  setLunch('tue', '  Githeri  ');
  assert.equal(state.week.days.tue.lunch, 'Githeri');
  assert.equal(state.saveStatus, 'saving');
});

test('an emptied lunch box goes back to yesterday\'s dinner and saves', () => {
  state.week.days.tue.lunch = 'Githeri';
  setLunch('tue', '   ');
  assert.equal('lunch' in state.week.days.tue, false, 'no stored lunch means the default shows again');
  assert.equal(state.saveStatus, 'saving');
});

test('tapToSwap: a first tap picks a meal up, a tap on another day swaps the two and saves', () => {
  state.lifted = null;
  state.week.days = { mon: { dinner: 'm1', breakfast: 'b1' }, tue: { dinner: 'm2', breakfast: 'b2' } };
  tapToSwap('dinner', 'mon');
  assert.deepEqual(state.lifted, { slot: 'dinner', day: 'mon' });
  assert.equal(state.saveStatus, 'saved', 'picking up changes nothing yet');
  tapToSwap('dinner', 'tue');
  assert.equal(state.week.days.mon.dinner, 'm2');
  assert.equal(state.week.days.tue.dinner, 'm1');
  assert.equal(state.week.days.mon.breakfast, 'b1', 'breakfasts stay where they were');
  assert.equal(state.lifted, null);
  assert.equal(state.saveStatus, 'saving');
});

test('tapToSwap: a second tap on the same meal puts it down, and a tap on the other row moves the pick-up', () => {
  state.lifted = null;
  state.week.days = { mon: { dinner: 'm1', breakfast: 'b1' }, tue: { dinner: 'm2', breakfast: 'b2' } };
  tapToSwap('dinner', 'mon');
  tapToSwap('dinner', 'mon');
  assert.equal(state.lifted, null);
  tapToSwap('dinner', 'mon');
  tapToSwap('breakfast', 'tue');
  assert.deepEqual(state.lifted, { slot: 'breakfast', day: 'tue' });
  assert.equal(state.week.days.tue.breakfast, 'b2', 'a dinner never swaps with a breakfast');
  assert.equal(state.saveStatus, 'saved');
});
