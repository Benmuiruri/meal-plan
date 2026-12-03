// The domain rules, fed Svelte state the way the app feeds them. Run with: npm test

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { swapSlots } from './domain.js';

const held = $state({ week: null });

test('the tests see real Svelte state: a stored object comes back wrapped, not as itself', () => {
  const made = { days: {} };
  held.week = made;
  assert.notEqual(held.week, made);
});

test('swapSlots trades two dinners when the days are Svelte state', () => {
  held.week = { days: { mon: { breakfast: 'b1', dinner: 'm1' }, tue: { breakfast: 'b2', dinner: 'm2' } } };
  const out = swapSlots(held.week.days, 'dinner', 'mon', 'tue');
  assert.deepEqual(out, { mon: { breakfast: 'b1', dinner: 'm2' }, tue: { breakfast: 'b2', dinner: 'm1' } });
  assert.equal(held.week.days.mon.dinner, 'm1'); // the input is left alone
});
