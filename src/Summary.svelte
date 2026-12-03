<script>
  import { menuReady } from './domain.js';
  import { state as app } from './store.svelte.js';
  import { saveWeek } from './summary.js';
  import WeekMeals from './WeekMeals.svelte';
  import GroceryList from './GroceryList.svelte';
  import Totals from './Totals.svelte';

  const ready = $derived(menuReady(app.week));
</script>

<div class="screen">
  <h2 class="screen-title">Summary</h2>

  {#if ready}
    <WeekMeals week={app.week} />
  {:else}
    <p class="empty-note">No menu yet — pick meals on the Choose meals tab, then save your menu from the Menu tab.</p>
  {/if}

  <p class="list-title">Grocery list</p>
  {#if app.week.groceries.length === 0}
    <p class="empty-note">Nothing on the list yet — tick staples on the Budget tab.</p>
  {:else}
    <GroceryList groceries={app.week.groceries} />
  {/if}

  {#if ready}
    <button type="button" class="btn-primary save-week-btn" onclick={saveWeek}>Save this week &amp; start the next</button>
  {/if}

  <Totals week={app.week} />
</div>
