// The Choose meals screen and its two sheets, through the rendered app. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { db } from './db.js';
import { state, flushSave, settleConfirm, confirmSheet } from './store.svelte.js';
import App from './App.svelte';

// the real resize needs a canvas
vi.mock('./image.js', () => ({ resizeImage: async (file) => file }));

const PHOTO = 'https://x.supabase.co/storage/v1/object/public/meal-images/steak.jpg';

beforeEach(() => {
  location.hash = '#/pick';
  state.phase = 'ready';
  state.route = 'pick';
  state.pickTab = 'mains';
  state.saveStatus = 'saved';
  state.errorMsg = '';
  state.addOpen = false;
  state.addName = '';
  state.editId = null;
  state.editName = '';
  state.mealSaving = false;
  state.history = null;
  state.session = { user: { id: 'u1' } };
  state.meals = [
    { id: 'm1', name: 'Steak', kind: 'main', archived: false, tint: '#123456', image_url: PHOTO },
    { id: 'm2', name: 'Matoke', kind: 'main', archived: true, tint: '#234567', image_url: null },
    { id: 'm3', name: 'Pilau', kind: 'main', archived: true, tint: '#345678', image_url: null },
    { id: 'b1', name: 'Mandazi', kind: 'breakfast', archived: false, tint: '#456789', image_url: null },
  ];
  state.week = {
    id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
    picks: { mains: ['m3'], breakfasts: [] }, days: {}, groceries: [],
  };
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
  vi.spyOn(db, 'listSavedWeeks').mockResolvedValue([{ id: 'w0', week_start: '2026-07-27' }]);
  vi.spyOn(db, 'uploadMealImage').mockResolvedValue('https://x.supabase.co/storage/v1/object/public/meal-images/new.jpg');
  vi.spyOn(db, 'removeMealImage').mockResolvedValue();
  vi.spyOn(db, 'addMeal').mockImplementation(async (userId, meal) => ({ id: 'new', archived: false, ...meal }));
  vi.spyOn(db, 'updateMeal').mockImplementation(async (id, fields) => ({ id, ...fields }));
});

afterEach(async () => {
  vi.useRealTimers();
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
  vi.restoreAllMocks();
});

const card = (name) => screen.getByRole('button', { name: new RegExp(`${name}$`) });
const nameBox = () => screen.getByPlaceholderText('Name');

// jsdom has no `inert` attribute, so read the property Svelte sets, on the element or any parent
function walledOff(el) {
  for (let at = el; at; at = at.parentElement) if (at.inert) return true;
  return false;
}

async function press(el) {
  await fireEvent.pointerDown(el, { button: 0, isPrimary: true, clientX: 50, clientY: 50 });
  await vi.advanceTimersByTimeAsync(500);
}

// a full hold, the way a finger does it: press, wait, lift — and the lift sends a tap
async function hold(el) {
  await press(el);
  await fireEvent.pointerUp(el);
  await fireEvent.click(el);
}

test('tapping a meal picks it, counts it and saves; a second tap unpicks it', async () => {
  render(App);
  assert.equal(card('Steak').getAttribute('aria-pressed'), 'false');
  assert.ok(screen.getByText('1 / 7'));
  await fireEvent.click(card('Steak'));
  assert.equal(card('Steak').getAttribute('aria-pressed'), 'true');
  assert.ok(screen.getByText('2 / 7'));
  assert.equal(state.saveStatus, 'saving');
  await fireEvent.click(card('Steak'));
  assert.equal(card('Steak').getAttribute('aria-pressed'), 'false');
});

test('the Breakfasts tab shows the breakfasts, their own count and their own add button', async () => {
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: 'Breakfasts' }));
  assert.ok(card('Mandazi'));
  assert.equal(screen.queryByRole('button', { name: /Steak$/ }), null);
  assert.ok(screen.getByText('Breakfasts picked'));
  assert.ok(screen.getByText('0 / 7'));
  assert.ok(screen.getByRole('button', { name: /Add a breakfast/ }));
});

test('an archived meal leaves the grid for a Restore list, unless it is still picked', async () => {
  render(App);
  assert.equal(screen.queryByRole('button', { name: /Matoke$/ }), null);
  assert.ok(card('Pilau'), 'a picked meal stays, or it could never be unpicked');
  const row = screen.getByText('Matoke').closest('.g-row');
  await fireEvent.click(within(row).getByRole('button', { name: 'Restore' }));
  await vi.waitFor(() => assert.ok(card('Matoke')));
  assert.deepEqual(db.updateMeal.mock.calls, [['m2', { archived: false }]]);
  assert.equal(screen.queryByText('Archived'), null);
});

test('Clear is offered only when something is picked, and asks before it clears', async () => {
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: 'Clear picked mains' }));
  await tick();
  assert.ok(screen.getByRole('dialog', { name: 'Clear 1 picked main?' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  await vi.waitFor(() => assert.ok(screen.getByText('0 / 7')));
  assert.equal(screen.queryByRole('button', { name: 'Clear picked mains' }), null);
});

test('a meal shows its photo, and a photo that fails to load becomes a plain tile', async () => {
  const { container } = render(App);
  const photo = container.querySelector('.meal-card img');
  assert.equal(photo.getAttribute('src'), PHOTO);
  assert.equal(container.querySelectorAll('.meal-card img').length, 1, 'a meal with no photo has no image');
  await fireEvent.error(photo);
  assert.equal(container.querySelector('.meal-card img'), null);
  assert.equal(container.querySelector('.meal-card .shade'), null);
  assert.ok(card('Steak'));
});

test('the date box shows the draft\'s Monday, follows an accepted date and goes back after a refused one', async () => {
  render(App);
  const box = screen.getByLabelText('The Monday this menu is for');
  assert.equal(box.value, '2026-08-03');
  await fireEvent.change(box, { target: { value: '2026-08-12' } });
  await vi.waitFor(() => assert.equal(state.week.week_start, '2026-08-10'));
  await vi.waitFor(() => assert.equal(box.value, '2026-08-10', 'a Wednesday snaps to its Monday'));
  await fireEvent.change(box, { target: { value: '2026-07-29' } });
  await vi.waitFor(() => assert.ok(screen.getByRole('dialog', { name: 'That week is already saved' })));
  assert.equal(box.value, '2026-08-10', 'the box never shows a Monday the draft does not have');
  assert.equal(state.week.week_start, '2026-08-10');
});

test('holding a meal opens its editor with the name ready to type, and the tap that ends the hold does nothing, wherever it lands', async () => {
  vi.useFakeTimers();
  const { container } = render(App);
  await press(card('Steak'));
  assert.ok(screen.getByRole('dialog', { name: 'Edit Steak' }));
  assert.equal(nameBox().value, 'Steak');
  assert.equal(document.activeElement, nameBox());
  assert.equal(walledOff(card('Steak')), true, 'the page behind an open sheet cannot be tapped');
  await fireEvent.pointerUp(card('Steak'));
  await fireEvent.click(container.querySelector('.sheet-backdrop'));
  assert.ok(screen.getByRole('dialog', { name: 'Edit Steak' }), 'lifting the finger does not close the editor it opened');
  assert.deepEqual(state.week.picks.mains, ['m3']);
  await fireEvent.click(container.querySelector('.sheet-backdrop'));
  assert.equal(screen.queryByRole('dialog'), null, 'the next tap is an ordinary tap again');
});

test('a hold that moves like a scroll, or ends early, opens nothing; a right-click opens the editor at once', async () => {
  vi.useFakeTimers();
  render(App);
  await fireEvent.pointerDown(card('Steak'), { button: 0, isPrimary: true, clientX: 50, clientY: 50 });
  await fireEvent.pointerMove(card('Steak'), { clientX: 50, clientY: 70 });
  await vi.advanceTimersByTimeAsync(600);
  assert.equal(screen.queryByRole('dialog'), null);
  await fireEvent.pointerDown(card('Steak'), { button: 0, isPrimary: true, clientX: 50, clientY: 50 });
  await vi.advanceTimersByTimeAsync(300);
  await fireEvent.pointerUp(card('Steak'));
  await vi.advanceTimersByTimeAsync(600);
  assert.equal(screen.queryByRole('dialog'), null);
  const shown = await fireEvent.contextMenu(card('Steak'));
  assert.equal(shown, false, 'the browser menu stays away');
  assert.ok(screen.getByRole('dialog', { name: 'Edit Steak' }));
});

test('Add a main opens a sheet with the name ready to type; Add saves the meal with its photo and closes the sheet', async () => {
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: /Add a main/ }));
  assert.ok(screen.getByRole('dialog', { name: 'Add a main' }));
  assert.equal(document.activeElement, nameBox());
  assert.equal(walledOff(card('Steak')), true, 'the page behind the sheet cannot be tapped');
  const file = new File(['x'], 'pilau.jpg', { type: 'image/jpeg' });
  await fireEvent.input(nameBox(), { target: { value: 'Biryani' } });
  await fireEvent.change(screen.getByLabelText('Photo (optional)'), { target: { files: [file] } });
  const pageWouldReload = await fireEvent.submit(nameBox().closest('form'));
  assert.equal(pageWouldReload, false);
  await vi.waitFor(() => assert.ok(card('Biryani')));
  assert.deepEqual(db.uploadMealImage.mock.calls, [[file]]);
  assert.equal(db.addMeal.mock.calls[0][1].name, 'Biryani');
  assert.match(db.addMeal.mock.calls[0][1].image_url, /new\.jpg$/);
  assert.equal(screen.queryByRole('dialog'), null);
});

test('a meal the server refuses keeps the sheet open with the reason and the typed name', async () => {
  db.addMeal.mockRejectedValue({ code: '23505', message: 'duplicate name' });
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: /Add a main/ }));
  await fireEvent.input(nameBox(), { target: { value: 'Steak' } });
  await fireEvent.submit(nameBox().closest('form'));
  await vi.waitFor(() => assert.ok(screen.getByText("Couldn't save: duplicate name")));
  assert.equal(nameBox().value, 'Steak');
  assert.equal(screen.getByRole('button', { name: 'Add' }).disabled, false);
});

test('while a meal is saving, Add is off and Cancel, the backdrop and Escape leave the sheet open', async () => {
  let finish;
  db.addMeal.mockReturnValue(new Promise((r) => { finish = r; }));
  const { container } = render(App);
  await fireEvent.click(screen.getByRole('button', { name: /Add a main/ }));
  await fireEvent.input(nameBox(), { target: { value: 'Biryani' } });
  await fireEvent.submit(nameBox().closest('form'));
  await vi.waitFor(() => assert.equal(screen.getByRole('button', { name: 'Add' }).disabled, true));
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.click(container.querySelector('.sheet-backdrop'));
  await fireEvent.keyDown(document, { key: 'Escape' });
  assert.ok(screen.getByRole('dialog', { name: 'Add a main' }));
  finish({ id: 'new', name: 'Biryani', kind: 'main', archived: false });
  await vi.waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
});

test('the editor renames a meal in place; Cancel and the backdrop close it without saving', async () => {
  vi.useFakeTimers();
  const { container } = render(App);
  await hold(card('Steak'));
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  assert.equal(screen.queryByRole('dialog'), null);
  await hold(card('Steak'));
  await fireEvent.click(container.querySelector('.sheet-backdrop'));
  assert.equal(screen.queryByRole('dialog'), null);
  await hold(card('Steak'));
  state.route = 'week';
  await tick();
  assert.ok(screen.getByRole('dialog', { name: 'Edit Steak' }), 'the editor stays above every screen');
  state.route = 'pick';
  await fireEvent.input(nameBox(), { target: { value: 'Ribeye' } });
  await fireEvent.submit(nameBox().closest('form'));
  await vi.waitFor(() => assert.ok(card('Ribeye')));
  assert.deepEqual(db.updateMeal.mock.calls, [['m1', { name: 'Ribeye' }]]);
  assert.equal(screen.queryByRole('dialog'), null);
});

test('the editor offers Archive for a live meal and Restore for an archived one, and a question walls the editor off too', async () => {
  vi.useFakeTimers();
  render(App);
  await hold(card('Pilau'));
  assert.ok(screen.getByRole('button', { name: 'Restore to the picking grid' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await hold(card('Steak'));
  await fireEvent.click(screen.getByRole('button', { name: 'Archive — hide from new menus' }));
  const question = screen.getByRole('dialog', { name: 'Archive Steak?' });
  assert.equal(walledOff(nameBox()), true, 'the sheet that asked goes behind the question');
  assert.equal(walledOff(question), false);
  await fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
  await vi.waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
  assert.deepEqual(db.updateMeal.mock.calls, [['m1', { archived: true }]]);
  assert.ok(screen.getByText('Steak').closest('.g-row'), 'the archived meal moves to the Restore list');
});
