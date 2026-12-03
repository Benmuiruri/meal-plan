<script>
  import { KIND_FOR_TAB, PICK_TARGET, TINTS } from './domain.js';
  import { state as app } from './store.svelte.js';
  import {
    togglePick, setPickTab, clearPicks, changeWeekStart, openAddSheet, openEditSheet, restoreMeal, hideBrokenPhoto,
  } from './meals.js';
  import { longPress } from './longPress.js';

  const kind = $derived(KIND_FOR_TAB[app.pickTab]);
  const picked = $derived(app.week.picks[app.pickTab]);
  // a picked meal stays on the grid even when archived (the other phone can
  // archive it mid-week) — hidden, it could never be unpicked
  const cards = $derived(app.meals.filter((m) => m.kind === kind && (!m.archived || picked.includes(m.id))));
  const archived = $derived(app.meals.filter((m) => m.kind === kind && m.archived && !picked.includes(m.id)));

  async function pickWeek(event) {
    const box = event.target;
    await changeWeekStart(box.value);
    // a refused or snapped date: the box must never show a Monday the draft does not have
    box.value = app.week.week_start;
  }
</script>

<div class="screen">
  <label class="week-pick">
    <span>Menu for week of</span>
    <input type="date" value={app.week.week_start} onchange={pickWeek} aria-label="The Monday this menu is for">
  </label>
  <div class="pick-toggle" role="tablist">
    <button type="button" class:is-active={app.pickTab === 'mains'} onclick={() => setPickTab('mains')}>Mains</button>
    <button type="button" class:is-active={app.pickTab === 'breakfasts'} onclick={() => setPickTab('breakfasts')}>Breakfasts</button>
  </div>
  <div class="pick-count">
    <span class="label">{app.pickTab === 'mains' ? 'Mains picked' : 'Breakfasts picked'}</span>
    <span class="pick-tally">
      <span class="count money">{picked.length} / {PICK_TARGET}</span>
      {#if picked.length}
        <button type="button" class="pick-clear" aria-label="Clear picked {app.pickTab}" onclick={() => clearPicks(app.pickTab)}>Clear</button>
      {/if}
    </span>
  </div>
  <div class="pick-grid">
    {#each cards as meal (meal.id)}
      <button type="button" class="meal-card" class:is-picked={picked.includes(meal.id)}
        style:background={meal.tint || TINTS[0]} aria-pressed={picked.includes(meal.id)}
        onclick={() => togglePick(meal.id)} use:longPress={() => openEditSheet(meal.id)}>
        {#if meal.image_url && !meal.photoBroken}
          <img src={meal.image_url} alt="" loading="lazy" onerror={() => hideBrokenPhoto(meal.id)}><span class="shade"></span>
        {/if}
        <span class="badge">✓</span>
        <span class="name">{meal.name}</span>
      </button>
    {/each}
    <button type="button" class="add-card" onclick={openAddSheet}>
      <span class="plus">+</span><span>Add a {kind}</span>
    </button>
  </div>
  <p class="pick-hint">Hold a meal to edit or archive it.</p>
  {#if archived.length}
    <p class="list-title">Archived</p>
    {#each archived as meal (meal.id)}
      <div class="g-row">
        <span class="g-name">{meal.name}</span>
        <button type="button" class="g-restore" disabled={app.mealSaving} onclick={() => restoreMeal(meal.id)}>Restore</button>
      </div>
    {/each}
  {/if}
</div>
