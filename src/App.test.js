// The app's frame: the loading, setup, error and sign-in screens, and what sits
// around every screen after sign-in. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { db } from './db.js';
import { state, scheduleSave, flushSave, confirmSheet, noticeSheet, settleConfirm } from './store.svelte.js';
import App from './App.svelte';

const session = { user: { id: 'u1' } };
const week = {
  id: 'w1', user_id: 'u1', week_start: '2026-08-03', budget: null, status: 'draft',
  picks: { mains: [], breakfasts: [] }, days: {}, groceries: [],
};

// what Supabase answers to the next sign-in
let signInAnswer;

beforeEach(() => {
  location.hash = '#/pick';
  state.phase = 'signin';
  state.loadingMsg = '';
  state.errorTitle = '';
  state.errorMsg = '';
  state.signinEmail = '';
  state.session = null;
  signInAnswer = Promise.resolve({ data: { session }, error: null });
  db.client = { auth: { signInWithPassword: vi.fn(() => signInAnswer) } };
  vi.spyOn(db, 'loadLibrary').mockResolvedValue({ meals: [{ id: 'm1' }], staples: [{ id: 's1' }] });
  vi.spyOn(db, 'loadActiveWeek').mockResolvedValue(week);
  vi.spyOn(db, 'saveWeek').mockResolvedValue();
});

afterEach(async () => {
  settleConfirm(false); // no test leaves a question open
  await flushSave();    // or a save timer running
  vi.restoreAllMocks();
});

const emailBox = () => screen.getByPlaceholderText('Email');
const passwordBox = () => screen.getByPlaceholderText('Password');
const signInButton = () => screen.getByRole('button', { name: 'Sign in' });

async function typeAndSubmit(email, password) {
  await fireEvent.input(emailBox(), { target: { value: email } });
  await fireEvent.input(passwordBox(), { target: { value: password } });
  return fireEvent.submit(signInButton().closest('form'));
}

test('the loading screen says Loading, or what the app is busy with', async () => {
  state.phase = 'loading';
  render(App);
  assert.ok(screen.getByText('Loading…'));
  state.loadingMsg = 'Saving the week…';
  await tick();
  assert.ok(screen.getByText('Saving the week…'));
});

test('the error screen names the problem, and Try again loads the data again', async () => {
  state.phase = 'error';
  state.errorTitle = "Can't confirm";
  state.errorMsg = 'Could not reach Supabase';
  state.session = session;
  render(App);
  assert.ok(screen.getByRole('heading', { name: "Can't confirm" }));
  assert.ok(screen.getByText('Could not reach Supabase'));
  await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await vi.waitFor(() => assert.equal(state.phase, 'ready'));
  assert.equal(screen.queryByRole('button', { name: 'Try again' }), null);
});

test('signing in sends the trimmed email and the password, then opens the app', async () => {
  render(App);
  const pageWouldReload = await typeAndSubmit('  bend@home.com ', 'secret');
  assert.equal(pageWouldReload, false, 'a reload would put the email and password in the address');
  assert.deepEqual(db.client.auth.signInWithPassword.mock.calls, [[{ email: 'bend@home.com', password: 'secret' }]]);
  await vi.waitFor(() => assert.equal(state.phase, 'ready'));
  assert.equal(screen.queryByPlaceholderText('Password'), null);
});

test('the Sign in button is off while a sign-in is running, so a second tap sends nothing', async () => {
  let answer;
  signInAnswer = new Promise((r) => { answer = r; });
  render(App);
  await typeAndSubmit('bend@home.com', 'secret');
  assert.equal(signInButton().disabled, true);
  answer({ data: {}, error: { code: 'invalid_credentials', message: 'x' } });
  await vi.waitFor(() => assert.equal(signInButton().disabled, false));
});

test('a wrong password says so, keeps the email and empties the password box', async () => {
  signInAnswer = Promise.resolve({ data: {}, error: { code: 'invalid_credentials', message: 'x' } });
  render(App);
  await fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
  await typeAndSubmit('bend@home.com', 'wrong');
  await vi.waitFor(() => assert.ok(screen.getByText('Wrong email or password.')));
  assert.equal(emailBox().value, 'bend@home.com');
  assert.equal(passwordBox().value, '');
  assert.equal(passwordBox().type, 'password', 'a shown password is hidden again');
});

test('the show-password button shows and hides what was typed, keeps the caret, and never submits', async () => {
  render(App);
  await fireEvent.input(emailBox(), { target: { value: 'bend@home.com' } });
  await fireEvent.input(passwordBox(), { target: { value: 'hunter2' } });
  passwordBox().setSelectionRange(3, 3);
  const show = screen.getByRole('button', { name: 'Show password' });
  await fireEvent.click(show);
  assert.equal(passwordBox().type, 'text');
  assert.equal(show.getAttribute('aria-pressed'), 'true');
  assert.equal(passwordBox().value, 'hunter2');
  assert.deepEqual([passwordBox().selectionStart, passwordBox().selectionEnd], [3, 3]);
  await fireEvent.click(show);
  assert.equal(passwordBox().type, 'password');
  assert.equal(show.getAttribute('aria-pressed'), 'false');
  assert.equal(db.client.auth.signInWithPassword.mock.calls.length, 0);
});

test('pressing the show-password button does not take the caret out of the password box', async () => {
  render(App);
  const notPrevented = await fireEvent.mouseDown(screen.getByRole('button', { name: 'Show password' }));
  assert.equal(notPrevented, false, 'the press is cancelled, so focus and the phone keyboard stay put');
});

// ── after sign-in ──────────────────────────────────────────────────────

function renderSignedIn() {
  state.phase = 'ready';
  state.route = 'pick';
  state.saveStatus = 'saved';
  state.saveErrorPermanent = false;
  state.week = structuredClone(week);
  state.editId = null;
  state.addOpen = false;
  state.mealSaving = false;
  return render(App);
}

const banner = () => screen.queryByRole('status');

// jsdom has no `inert` attribute, so read the property Svelte sets, on the element or any parent
function walledOff(el) {
  for (let at = el; at; at = at.parentElement) if (at.inert) return true;
  return false;
}

test('a failed save shows Not saved and a banner with Retry; the next edit clears the banner at once', async () => {
  db.saveWeek.mockRejectedValue({ message: 'network down' });
  renderSignedIn();
  assert.ok(screen.getByText('Saved'));
  assert.equal(banner(), null);
  await flushSave();
  await tick();
  assert.ok(screen.getByText('Not saved'));
  assert.match(banner().textContent, /Couldn't save — check your connection/);
  assert.ok(screen.getByRole('button', { name: 'Retry' }));
  scheduleSave();
  await tick();
  assert.equal(banner(), null);
  assert.ok(screen.getByText('Saving'));
});

test('Retry sends the save again: a second failure keeps the same button in focus, a success removes the banner', async () => {
  db.saveWeek.mockRejectedValue({ message: 'network down' });
  renderSignedIn();
  await flushSave();
  await tick();
  const retry = screen.getByRole('button', { name: 'Retry' });
  retry.focus();
  await fireEvent.click(retry);
  await vi.waitFor(() => assert.equal(db.saveWeek.mock.calls.length, 2));
  await tick();
  assert.equal(screen.getByRole('button', { name: 'Retry' }), retry, 'the banner is not rebuilt');
  assert.equal(document.activeElement, retry);
  db.saveWeek.mockResolvedValue();
  await fireEvent.click(retry);
  await vi.waitFor(() => assert.equal(banner(), null));
  assert.ok(screen.getByText('Saved'));
});

test('a save that can never succeed offers Reload, not Retry, and admits what is lost', async () => {
  db.saveWeek.mockRejectedValue({ message: 'network down' });
  renderSignedIn();
  await flushSave();
  db.saveWeek.mockRejectedValue({ permanent: true, message: 'row gone' });
  await flushSave();
  await tick();
  assert.ok(screen.getByRole('button', { name: 'Reload' }));
  assert.equal(screen.queryByRole('button', { name: 'Retry' }), null);
  assert.match(banner().textContent, /unsaved changes will be lost/);
});

test('the tab bar links to the five screens and marks the open one', async () => {
  renderSignedIn();
  const links = screen.getAllByRole('link');
  assert.deepEqual(links.map((a) => [a.textContent.trim(), a.getAttribute('href')]), [
    ['Choose meals', '#/pick'], ['Menu', '#/week'], ['Budget', '#/budget'], ['Summary', '#/summary'], ['History', '#/history'],
  ]);
  state.route = 'budget';
  await tick();
  assert.deepEqual(links.filter((a) => a.classList.contains('is-active')).map((a) => a.textContent.trim()), ['Budget']);
});

test('a question covers the app, starts on Cancel, and each button gives its answer', async () => {
  renderSignedIn();
  const menuTab = screen.getByRole('link', { name: 'Menu' });
  assert.equal(walledOff(menuTab), false);
  const asked = confirmSheet({ title: 'Save this week?', body: 'It moves to History.', confirmLabel: 'Save week' });
  await tick();
  const sheet = screen.getByRole('dialog', { name: 'Save this week?' });
  assert.ok(screen.getByText('It moves to History.'));
  assert.equal(document.activeElement, screen.getByRole('button', { name: 'Cancel' }), 'the safe answer has the focus');
  assert.equal(walledOff(menuTab), true, 'nothing under the question can be tapped');
  assert.equal(walledOff(sheet), false);
  await fireEvent.click(screen.getByRole('button', { name: 'Save week' }));
  assert.equal(await asked, true);
  assert.equal(screen.queryByRole('dialog'), null);
  assert.equal(walledOff(menuTab), false, 'an answered question gives the app back');

  const again = confirmSheet({ title: 'Save this week?', body: '', confirmLabel: 'Save week' });
  await tick();
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  assert.equal(await again, false);

  const third = confirmSheet({ title: 'Save this week?', body: '', confirmLabel: 'Save week' });
  await tick();
  await fireEvent.click(document.querySelector('.sheet-backdrop'));
  assert.equal(await third, false, 'a tap outside the sheet is a no');
});

test('a notice has one button, Okay, and starts on it, even when it lands over an open question', async () => {
  renderSignedIn();
  const asked = confirmSheet({ title: 'Archive Steak?', body: '', confirmLabel: 'Archive' });
  await tick();
  noticeSheet({ title: 'Not saved', body: "The week wasn't saved." });
  await tick();
  assert.equal(document.activeElement, screen.getByRole('button', { name: 'Okay' }));
  assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
  assert.equal(await asked, false, 'the question it replaced is answered no');
  await fireEvent.click(screen.getByRole('button', { name: 'Okay' }));
  assert.equal(screen.queryByRole('dialog'), null);
});

test('Escape answers an open question first, then closes the meal editor, but not while its save is running', async () => {
  renderSignedIn();
  state.editId = 'm1';
  const asked = confirmSheet({ title: 'Archive Steak?', body: '', confirmLabel: 'Archive' });
  await tick();
  await fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(await asked, false);
  assert.equal(state.editId, 'm1', 'the question was on top, so only it closes');
  state.mealSaving = true;
  await fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(state.editId, 'm1');
  state.mealSaving = false;
  await fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(state.editId, null);
  state.addOpen = true;
  await fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(state.addOpen, false);
});

test('no screen uses the browser\'s own pop-up dialogs: every question goes through the question sheet', () => {
  for (const file of readdirSync('src').filter((name) => !name.includes('.test.'))) {
    const code = readFileSync(`src/${file}`, 'utf8');
    assert.doesNotMatch(code, /(^|[^\w])(confirm|alert|prompt)\(/, file);
  }
});
