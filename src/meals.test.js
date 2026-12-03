// Choose-meals actions, run against a fake Supabase client. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { db } from './db.js';
import { MEAL_REQUEST_CEILING_MS } from './domain.js';
import { state, flushSave, settleConfirm } from './store.svelte.js';
import {
  togglePick, saveMenu, openAddSheet, closeAddSheet, openEditSheet, closeEditSheet,
  addMeal, editMeal, archiveMeal, restoreMeal, hideBrokenPhoto,
} from './meals.js';

// the real resize needs a canvas; the actions only need to hand its result on.
// A file marked `hangs` never finishes shrinking.
vi.mock('./image.js', () => ({
  resizeImage: (file) => (file.hangs ? new Promise(() => {}) : Promise.resolve({ resizedFrom: file })),
}));

const REJECTED = { code: '23505', message: 'duplicate name' }; // a coded answer: the server said no
const NO_ANSWER = { code: '', message: 'Failed to fetch' };     // no code: the write may have landed

// One fake for the meals table, the weeks table and photo storage. `hold`
// parks the meal write until release() so a test can act while it is in flight.
function fakeMealsClient({ failWith = null, hold = false } = {}) {
  const log = { inserts: [], updates: [], uploads: [], removed: [] };
  let release;
  const held = hold ? new Promise((r) => { release = r; }) : null;
  return {
    ...log,
    release: () => release(),
    from(table) {
      const q = { op: null, payload: null, id: null };
      const b = {
        insert(payload) { q.op = 'insert'; q.payload = payload; return b; },
        update(payload) { q.op = 'update'; q.payload = payload; return b; },
        eq(col, val) { if (col === 'id') q.id = val; return b; },
        select: () => b,
        single: () => b,
        async then(resolve) {
          if (table !== 'meals') return resolve({ data: [{ id: 'w1' }], error: null });
          if (held) await held;
          if (failWith) return resolve({ data: null, error: failWith });
          if (q.op === 'insert') {
            log.inserts.push(q.payload);
            return resolve({ data: { id: 'new-meal', archived: false, ...q.payload }, error: null });
          }
          log.updates.push({ id: q.id, fields: q.payload });
          resolve({ data: [{ id: q.id, ...q.payload }], error: null });
        },
      };
      return b;
    },
    storage: {
      from: () => ({
        upload: async (path, blob) => { log.uploads.push({ path, blob }); return { data: { path }, error: null }; },
        remove: async (paths) => { log.removed.push(...paths); return { data: null, error: null }; },
        getPublicUrl: (path) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/meal-images/${path}` } }),
      }),
    },
  };
}

const sevenMains = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'];

beforeEach(() => {
  state.phase = 'ready';
  state.saveStatus = 'saved';
  state.errorMsg = '';
  state.pickTab = 'mains';
  state.addOpen = false;
  state.addName = '';
  state.editId = null;
  state.editName = '';
  state.session = { user: { id: 'u1' } };
  state.meals = [
    { id: 'm1', name: 'Steak', kind: 'main', archived: false, image_url: 'https://x.supabase.co/storage/v1/object/public/meal-images/old.jpg' },
    { id: 'm2', name: 'Matoke', kind: 'main', archived: true, image_url: null },
  ];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
    picks: { mains: [], breakfasts: [] }, days: {}, groceries: [],
  };
  db.client = fakeMealsClient();
});

afterEach(async () => {
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
});

test('togglePick picks a meal into the first free day and saves; a second tap unpicks it', () => {
  togglePick('m1');
  assert.deepEqual(state.week.picks.mains, ['m1']);
  assert.equal(state.week.days.mon.dinner, 'm1');
  assert.equal(state.saveStatus, 'saving');
  togglePick('m1');
  assert.deepEqual(state.week.picks.mains, []);
  assert.equal(state.week.days.mon.dinner, null);
});

test('an 8th pick changes nothing and saves nothing — it gets a notice', () => {
  state.week.picks.mains = [...sevenMains];
  togglePick('m8');
  assert.deepEqual(state.week.picks.mains, sevenMains);
  assert.equal(state.saveStatus, 'saved');
  assert.equal(state.confirm.notice, true);
  assert.match(state.confirm.title, /7 meals already selected/);
});

test('saveMenu asks first: a no changes nothing, a yes confirms the menu and saves', async () => {
  state.week.picks.mains = ['m1'];
  const declined = saveMenu();
  assert.match(state.confirm.body, /1 main and 0 breakfasts so far/);
  settleConfirm(false);
  await declined;
  assert.equal(state.week.picks.confirmed, undefined);
  assert.equal(state.saveStatus, 'saved');

  const agreed = saveMenu();
  settleConfirm(true);
  await agreed;
  assert.equal(state.week.picks.confirmed, true);
  assert.equal(state.saveStatus, 'saving');
});

test('addMeal uploads the resized photo, then saves the meal with its address and closes the sheet', async () => {
  openAddSheet();
  state.pickTab = 'breakfasts';
  const file = { name: 'IMG_1.heic' };
  await addMeal('  Mandazi  ', file);
  assert.deepEqual(db.client.uploads[0].blob, { resizedFrom: file });
  const [row] = db.client.inserts;
  assert.equal(row.name, 'Mandazi');
  assert.equal(row.kind, 'breakfast');
  assert.equal(row.user_id, 'u1');
  assert.match(row.image_url, /meal-images\/.+\.jpg$/);
  assert.equal(state.meals.at(-1).id, 'new-meal');
  assert.equal(state.addOpen, false);
});

test('a rejected addMeal keeps the sheet and the typed name, says why, and removes the photo it uploaded', async () => {
  db.client = fakeMealsClient({ failWith: REJECTED });
  openAddSheet();
  await addMeal('Mandazi', { name: 'a.jpg' });
  assert.equal(state.meals.length, 2);
  assert.equal(state.addOpen, true);
  assert.equal(state.addName, 'Mandazi');
  assert.equal(state.errorMsg, "Couldn't save: duplicate name");
  assert.deepEqual(db.client.removed, [db.client.uploads[0].path]);
  assert.equal(state.mealSaving, false);
});

test('editMeal renames the meal in place, swaps in a new photo and gives a broken one a fresh chance', async () => {
  const meal = state.meals[0];
  meal.photoBroken = true;
  openEditSheet('m1');
  await editMeal(' Ribeye ', { name: 'b.jpg' });
  assert.equal(db.client.updates[0].id, 'm1');
  assert.equal(db.client.updates[0].fields.name, 'Ribeye');
  assert.match(db.client.updates[0].fields.image_url, /meal-images\/.+\.jpg$/);
  assert.equal(state.meals[0], meal, 'picks and cards point at this object');
  assert.equal(meal.name, 'Ribeye');
  assert.equal('photoBroken' in meal, false);
  assert.equal(state.editId, null);
});

test('a rejected editMeal keeps the sheet and the typed name, and removes only the new photo', async () => {
  db.client = fakeMealsClient({ failWith: REJECTED });
  openEditSheet('m1');
  await editMeal('Ribeye', { name: 'b.jpg' });
  assert.equal(state.meals[0].name, 'Steak');
  assert.equal(state.editId, 'm1');
  assert.equal(state.editName, 'Ribeye');
  assert.equal(state.errorMsg, "Couldn't save: duplicate name");
  assert.deepEqual(db.client.removed, [db.client.uploads[0].path], 'the replaced photo is never touched');
  assert.equal(state.mealSaving, false);
});

test('an editMeal that gets no answer from the server keeps the photo it uploaded', async () => {
  db.client = fakeMealsClient({ failWith: NO_ANSWER });
  openEditSheet('m1');
  await editMeal('Ribeye', { name: 'b.jpg' });
  assert.equal(db.client.uploads.length, 1);
  assert.deepEqual(db.client.removed, [], 'the meal may already point at it');
});

test('archiveMeal refuses a meal on this week\'s menu, and asks nothing', async () => {
  state.week.picks.mains = ['m1'];
  openEditSheet('m1');
  await archiveMeal();
  assert.equal(state.confirm, null);
  assert.equal(state.errorMsg, "It's on this week's menu — unpick it first, then archive.");
  assert.deepEqual(db.client.updates, []);
});

test('archiveMeal asks first, then archives the meal and closes the editor', async () => {
  openEditSheet('m1');
  const done = archiveMeal();
  assert.equal(state.confirm.title, 'Archive Steak?');
  settleConfirm(true);
  await done;
  assert.deepEqual(db.client.updates, [{ id: 'm1', fields: { archived: true } }]);
  assert.equal(state.meals[0].archived, true);
  assert.equal(state.editId, null);
});

test('a refused archive keeps the editor open, says why, and leaves the meal alone', async () => {
  db.client = fakeMealsClient({ failWith: REJECTED });
  openEditSheet('m1');
  const done = archiveMeal();
  settleConfirm(true);
  await done;
  assert.equal(state.editId, 'm1');
  assert.equal(state.errorMsg, "Couldn't archive: duplicate name");
  assert.equal(state.meals[0].archived, false);
  assert.equal(state.mealSaving, false, 'the editor can be used again');
});

test('restoreMeal brings an archived meal back; a failure says so and leaves it archived', async () => {
  state.errorMsg = 'stale';
  await restoreMeal('m2');
  assert.equal(state.meals[1].archived, false);
  assert.equal(state.errorMsg, '', 'an old failure message does not outlive the restore');

  state.meals[1].archived = true;
  db.client = fakeMealsClient({ failWith: REJECTED });
  await restoreMeal('m2');
  assert.equal(state.meals[1].archived, true);
  assert.equal(state.confirm.title, 'Restore failed');
});

test('openEditSheet fills the sheet from the meal and closes the add sheet', () => {
  openAddSheet();
  state.errorMsg = 'stale';
  openEditSheet('m1');
  assert.equal(state.editId, 'm1');
  assert.equal(state.editName, 'Steak');
  assert.equal(state.addOpen, false);
  assert.equal(state.errorMsg, '');
});

test('one meal write at a time: while a save is in flight nothing closes, reopens or saves twice', async () => {
  db.client = fakeMealsClient({ hold: true });
  openAddSheet();
  const first = addMeal('Mandazi', null);
  assert.equal(state.mealSaving, true);
  closeAddSheet();
  assert.equal(state.addOpen, true, 'a sheet whose save is in flight stays open');
  openEditSheet('m1');
  assert.equal(state.editId, null, 'the editor does not open over it');
  await addMeal('Mandazi', null);
  await restoreMeal('m2');
  db.client.release();
  await first;
  assert.equal(db.client.inserts.length, 1);
  assert.deepEqual(db.client.updates, []);
  assert.equal(state.mealSaving, false);

  db.client = fakeMealsClient({ hold: true });
  openEditSheet('m1');
  const edit = editMeal('Ribeye', null);
  closeEditSheet();
  assert.equal(state.editId, 'm1', 'the editor stays open while its save is in flight');
  await archiveMeal();
  assert.equal(state.confirm, null, 'Archive asks nothing meanwhile');
  db.client.release();
  await edit;
  assert.equal(state.editId, null);
});

const slowWrites = {
  addMeal: () => { openAddSheet(); return addMeal('Mandazi', null); },
  'addMeal with a photo that never finishes shrinking': () => {
    db.client = fakeMealsClient();
    openAddSheet();
    return addMeal('Mandazi', { hangs: true });
  },
  editMeal: () => { openEditSheet('m1'); return editMeal('Ribeye', null); },
  archiveMeal: () => {
    openEditSheet('m1');
    const pending = archiveMeal();
    settleConfirm(true);
    return pending;
  },
  restoreMeal: () => restoreMeal('m2'),
};

test.each(Object.entries(slowWrites))('%s that times out locks the app into a resync', async (_name, start) => {
  vi.useFakeTimers();
  try {
    db.client = fakeMealsClient({ hold: true });
    const pending = start();
    await vi.advanceTimersByTimeAsync(MEAL_REQUEST_CEILING_MS + 1);
    await pending;
    assert.equal(state.phase, 'error');
    assert.equal(state.errorTitle, "Can't confirm");
    assert.equal(state.confirm, null, 'nothing opens over the error screen');
    assert.equal(state.addOpen, false);
    assert.equal(state.editId, null);
    assert.equal(state.mealSaving, false);
  } finally {
    vi.useRealTimers();
  }
});

test('hideBrokenPhoto marks the meal so its card shows a plain tile', () => {
  hideBrokenPhoto('m1');
  assert.equal(state.meals[0].photoBroken, true);
});
