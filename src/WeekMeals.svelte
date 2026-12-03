<script>
  import { DAY_KEYS, lunchFor } from './domain.js';
  import { mealName } from './meals.js';

  let { week } = $props();
</script>

<div class="board sum-board">
  <div class="board-head">Week of {week.week_start}</div>
  {#each DAY_KEYS as day}
    {@const lunch = lunchFor(week.days, day)}
    <div class="sum-day">
      <span class="d">{day.toUpperCase()}</span>
      <span class="meals-col">
        <span class="m-line"><span class="k">B</span>{mealName(week.days[day]?.breakfast)}</span>
        <span class="m-line"><span class="k">D</span>{mealName(week.days[day]?.dinner)}</span>
        {#if lunch}
          <span class="m-line lunch"><span class="k">L</span>{lunch.custom ?? mealName(lunch.mealId)}</span>
        {/if}
      </span>
    </div>
  {/each}
</div>
