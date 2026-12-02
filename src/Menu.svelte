<script>
  import { DAY_KEYS, DAY_NAMES, PICK_TARGET, lunchFor, menuReady } from './domain.js';
  import { state as app } from './store.svelte.js';
  import { saveMenu } from './meals.js';
  import { setLunch, tapToSwap } from './menu.js';

  const picks = $derived(app.week.picks);
  const pickedLists = $derived([['Mains', picks.mains], ['Breakfasts', picks.breakfasts]]);
  const mealName = (id) => app.meals.find((m) => m.id === id)?.name ?? '—';

  function usualLunch(day) {
    const lunch = lunchFor(app.week.days, day);
    if (!lunch?.mealId) return 'Add a lunch';
    return `${mealName(lunch.mealId)} — from ${DAY_NAMES[DAY_KEYS[DAY_KEYS.indexOf(day) - 1]]}'s pot`;
  }

  function typeLunch(day, event) {
    const box = event.target;
    setLunch(day, box.value);
    // the box shows what was kept: the words without the spaces around them, or nothing
    box.value = app.week.days[day]?.lunch ?? '';
  }
</script>

{#snippet slot(day, row, tag)}
  <button type="button" class="slot slot--{row}"
    class:is-lifted={app.lifted?.slot === row && app.lifted.day === day}
    onclick={() => tapToSwap(row, day)}>
    <span class="tag">{tag}</span><span class="meal">{mealName(app.week.days[day]?.[row])}</span>
  </button>
{/snippet}

<div class="screen">
  {#if !menuReady(app.week)}
    <div class="week-locked">
      <p class="big">Choose {PICK_TARGET} mains and {PICK_TARGET} breakfasts to build your menu.</p>
      <p class="counts money">Mains {picks.mains.length}/{PICK_TARGET} · Breakfasts {picks.breakfasts.length}/{PICK_TARGET}</p>
      {#each pickedLists as [title, ids]}
        {#if ids.length}
          <div class="picked-block">
            <p class="picked-title">{title}</p>
            <ol class="picked-names">
              {#each ids as id}<li>{mealName(id)}</li>{/each}
            </ol>
          </div>
        {/if}
      {/each}
      {#if picks.mains.length + picks.breakfasts.length > 0}
        <button type="button" class="btn-primary save-menu-btn" onclick={saveMenu}>Save menu</button>
        <p class="save-menu-hint">Days without a meal stay open for leftovers.</p>
      {/if}
    </div>
  {:else}
    <div class="board">
      <div class="board-head">This week's menu</div>
      {#each DAY_KEYS as day}
        <div class="board-day">
          <div class="day-name">{DAY_NAMES[day]}</div>
          {@render slot(day, 'breakfast', 'Breakfast')}
          {@render slot(day, 'dinner', 'Tonight')}
          <div class="slot slot--lunch">
            <span class="tag">Lunch</span>
            <input class="lunch-input" type="text" maxlength="80" autocomplete="off"
              aria-label="{DAY_NAMES[day]}'s lunch" value={app.week.days[day]?.lunch ?? ''}
              placeholder={usualLunch(day)} onchange={(event) => typeLunch(day, event)}>
          </div>
        </div>
      {/each}
    </div>
    {#if app.lifted}
      {@const row = app.lifted.slot}
      <div class="swap-hint">
        Trading {DAY_NAMES[app.lifted.day]}'s {row} — tap another {row} to swap, or tap it again to cancel.
        {#if row === 'dinner'}Lunches follow automatically.{/if}
      </div>
    {/if}
  {/if}
</div>
