// Menu-screen actions. Run with: npm test

import { test, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { state, flushSave } from './store.svelte.js';
import { setLunch } from './menu.js';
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
