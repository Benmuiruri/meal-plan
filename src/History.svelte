<script>
  import { computeTotals, fmtDate, fmtNum } from './domain.js';
  import { state as app } from './store.svelte.js';
  import { deleteWeek, retryHistory } from './history.js';
  import WeekMeals from './WeekMeals.svelte';
  import GroceryList from './GroceryList.svelte';
  import Totals from './Totals.svelte';

  const openWeek = $derived(app.history?.find((w) => w.week_start === app.historyDetail));
</script>

<div class="screen">
  <h2 class="screen-title">History</h2>
  {#if openWeek}
    <p><a class="hist-back" href="#/history">← All weeks</a></p>
    <WeekMeals week={openWeek} />
    <p class="list-title">Grocery list</p>
    {#if openWeek.groceries.length === 0}
      <p class="empty-note">No groceries were listed.</p>
    {:else}
      <GroceryList groceries={openWeek.groceries} />
    {/if}
    <button type="button" class="btn-archive delete-week-btn" onclick={() => deleteWeek(openWeek.id)}>Delete this week's record</button>
    <!-- a fresh bar for each week, or Remaining would count from one week's number to the next -->
    {#key openWeek.id}<Totals week={openWeek} />{/key}
  {:else if app.historyError}
    <p class="empty-note">{app.historyError}</p>
    <button type="button" class="btn-primary" onclick={retryHistory}>Try again</button>
  {:else if app.historyDetail}
    <p class="empty-note">{app.history ? 'No saved week for that date.' : 'Loading…'}</p>
    <p><a class="hist-back" href="#/history">← All weeks</a></p>
  {:else if !app.history}
    <p class="empty-note">Loading…</p>
  {:else if app.history.length === 0}
    <p class="empty-note">No saved weeks yet — when a week is done, save it from the Summary tab.</p>
  {:else}
    {#each app.history as week (week.id)}
      <a class="hist-row" href="#/history/{week.week_start}">
        <span class="hist-date">Week of {fmtDate(week.week_start)}</span>
        <span class="money">{fmtNum(computeTotals(week).total)}{week.budget != null ? ` / ${fmtNum(week.budget)}` : ''}</span>
      </a>
    {/each}
  {/if}
</div>
