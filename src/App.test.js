// The app's frame: loading, setup, error and sign-in screens. Run with: npm test

import { test, beforeEach, afterEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { db } from './db.js';
import { state } from './store.svelte.js';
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
});

afterEach(() => vi.restoreAllMocks());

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
  state.errorTitle = "Can't load";
  state.errorMsg = 'Could not reach Supabase';
  state.session = session;
  render(App);
  assert.ok(screen.getByRole('heading', { name: "Can't load" }));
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
