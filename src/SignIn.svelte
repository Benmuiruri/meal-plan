<script>
  import { tick } from 'svelte';
  import { state as app } from './store.svelte.js';
  import { signIn } from './startup.js';

  let email = $state(app.signinEmail);
  let password = $state('');
  let shown = $state(false);
  let busy = $state(false);
  let passwordBox;

  async function submit(event) {
    event.preventDefault();
    busy = true;
    const ok = await signIn(email.trim(), password);
    busy = false;
    if (ok) return;
    email = app.signinEmail;
    password = '';
    shown = false;
  }

  async function togglePassword() {
    const { selectionStart, selectionEnd } = passwordBox;
    shown = !shown;
    await tick();
    // the type flip drops the caret to the end in some browsers
    if (selectionStart != null) passwordBox.setSelectionRange(selectionStart, selectionEnd);
  }
</script>

<h2>Sign in</h2>
<p>One household account — the same email and password works for both of you, on any device. Each device stays signed in.</p>
<form onsubmit={submit}>
  <input class="field" type="email" name="email" placeholder="Email" required autocomplete="username" bind:value={email}>
  <div class="field-password">
    <input class="field" type={shown ? 'text' : 'password'} name="password" placeholder="Password" required
      autocomplete="current-password" bind:value={password} bind:this={passwordBox}>
    <!-- mousedown is cancelled so the press never takes focus: the caret and the phone keyboard stay put -->
    <button type="button" class="pw-toggle" aria-pressed={shown} aria-label="Show password"
      onmousedown={(event) => event.preventDefault()} onclick={togglePassword}>
      <svg class="icon-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1.9 12S5.5 5.6 12 5.6 22.1 12 22.1 12 18.5 18.4 12 18.4 1.9 12 1.9 12Z"/><circle cx="12" cy="12" r="3.1"/></svg>
      <svg class="icon-eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1.9 12S5.5 5.6 12 5.6 22.1 12 22.1 12 18.5 18.4 12 18.4 1.9 12 1.9 12Z"/><circle cx="12" cy="12" r="3.1"/><path d="M4.2 19.8 19.8 4.2"/></svg>
    </button>
  </div>
  <button class="btn-primary" type="submit" disabled={busy}>Sign in</button>
  {#if app.errorMsg}<p class="error">{app.errorMsg}</p>{/if}
</form>
