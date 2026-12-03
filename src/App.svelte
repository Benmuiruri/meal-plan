<script>
  import { state as app, flushSave, settleConfirm } from './store.svelte.js';
  import { resync } from './startup.js';
  import { closeAddSheet, closeEditSheet } from './meals.js';
  import SignIn from './SignIn.svelte';
  import QuestionSheet from './QuestionSheet.svelte';
  import ChooseMeals from './ChooseMeals.svelte';
  import Menu from './Menu.svelte';
  import Budget from './Budget.svelte';
  import Summary from './Summary.svelte';
  import History from './History.svelte';
  import MealSheet from './MealSheet.svelte';

  const tabs = [
    { key: 'pick', label: 'Choose meals', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>' },
    { key: 'week', label: 'Menu', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 2.5V6M16 2.5V6"/></svg>' },
    { key: 'budget', label: 'Budget', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16.5 13.5h.01M3 7l13-3.6L17.5 7"/></svg>' },
    { key: 'summary', label: 'Summary', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 3.5h12V21l-2.4-1.7L13.2 21l-2.4-1.7L8.4 21 6 19.3z"/><path d="M9.5 8.5h5M9.5 12.5h5"/></svg>' },
    { key: 'history', label: 'History', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>' },
  ];
  const saveLabels = { saved: 'Saved', saving: 'Saving', error: 'Not saved' };

  const mealInEditor = $derived(app.meals.find((m) => m.id === app.editId));

  // Escape is the keyboard way out: the question is on top, then the editor, then the add sheet
  function closeOnEscape(event) {
    if (event.key !== 'Escape') return;
    if (app.confirm) settleConfirm(false);
    else if (app.editId) closeEditSheet();
    else if (app.addOpen) closeAddSheet();
  }
</script>

<svelte:document onkeydown={closeOnEscape} />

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
{:else}
  <!-- inert: nothing under an open question or sheet can be tapped, tabbed to or read out.
       A question is on top of everything, even the sheet that asked it. -->
  <div inert={!!app.confirm}>
    <div inert={!!mealInEditor || app.addOpen}>
      <header class="header">
        <span class="brand">THE WEEKLY <span class="accent">POT</span></span>
        <span class="save-state" data-status={app.saveStatus}>
          <span class="dot"></span><span class="label">{saveLabels[app.saveStatus]}</span>
        </span>
      </header>
      {#if app.saveStatus === 'error'}
        <div class="banner" role="status">
          {#if app.saveErrorPermanent}
            <span>Something's wrong with this week's data and it can't be saved. Reloading starts fresh — unsaved changes will be lost.</span>
            <button type="button" onclick={() => location.reload()}>Reload</button>
          {:else}
            <span>Couldn't save — check your connection. Your changes are still here; retry sends them again.</span>
            <button type="button" onclick={flushSave}>Retry</button>
          {/if}
        </div>
      {/if}
      {#if app.route === 'pick'}<ChooseMeals />{:else if app.route === 'week'}<Menu />{:else if app.route === 'budget'}<Budget />{:else if app.route === 'summary'}<Summary />{:else if app.route === 'history'}<History />{/if}
      <nav class="tabbar">
        {#each tabs as tab}
          <a href="#/{tab.key}" class:is-active={app.route === tab.key}>{@html tab.icon}<span>{tab.label}</span></a>
        {/each}
      </nav>
    </div>
    <!-- the editor is here, above every screen, so changing tabs mid-save cannot hide it -->
    {#if mealInEditor}
      <MealSheet meal={mealInEditor} />
    {:else if app.addOpen}
      <MealSheet />
    {/if}
  </div>
  {#if app.confirm}<QuestionSheet />{/if}
{/if}
