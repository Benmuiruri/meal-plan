<script>
  import { state as app } from './store.svelte.js';
  import { resync } from './startup.js';
  import SignIn from './SignIn.svelte';
</script>

{#if app.phase !== 'ready'}
  <div class="gate">
    <div class="board-title">The Weekly <span class="accent">Pot</span></div>
    <p class="tagline">One week. One board. One list.</p>
    <div class="gate-card">
      {#if app.phase === 'loading'}
        <p>{app.loadingMsg || 'Loading…'}</p>
      {:else if app.phase === 'config'}
        <h2>Almost ready</h2>
        <p>This copy isn't connected to Supabase yet. Three steps, once:</p>
        <ol>
          <li>Create a free project at <code>supabase.com</code>.</li>
          <li>In the SQL Editor, run the contents of <code>schema.sql</code>.</li>
          <li>Open <code>src/config.js</code> and paste your Project URL and anon key into the <code>CONFIG</code> block.</li>
        </ol>
      {:else if app.phase === 'signin'}
        <SignIn />
      {:else if app.phase === 'error'}
        <h2>{app.errorTitle}</h2>
        <p>{app.errorMsg}</p>
        <button class="btn-primary" type="button" onclick={resync}>Try again</button>
      {/if}
    </div>
  </div>
{/if}
