// The data layer, fed Svelte state and a real Supabase client whose network is stubbed.
// Run with: npm test

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { db } from './db.js';

const held = $state({ week: null });

test('a week held in Svelte state reaches Supabase as the same plain JSON', async () => {
  const week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: 2500, status: 'draft',
    picks: { mains: ['m1'], breakfasts: [] },
    days: { mon: { breakfast: null, dinner: 'm1', lunch: 'Leftovers' } },
    groceries: [{ id: 'g1', stapleId: 's1', name: 'Eggs', price: 100 }],
  };
  held.week = week;
  const sent = [];
  db.client = createClient('https://example.supabase.co', 'anon-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (url, init) => {
        sent.push({ method: init.method, body: JSON.parse(init.body) });
        return new Response(JSON.stringify([{ id: 'w1' }]), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      },
    },
  });
  await db.saveWeek(held.week);
  const { id, user_id, status, ...payload } = week;
  assert.deepEqual(sent, [{ method: 'PATCH', body: payload }]);
});
