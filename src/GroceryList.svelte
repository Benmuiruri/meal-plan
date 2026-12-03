<script>
  import { fmtNum } from './domain.js';

  let { groceries } = $props();
</script>

{#each groceries as grocery, i}
  <div class="g-row shop-row">
    <span class="g-num">{i + 1}.</span>
    <span class="g-name">{grocery.name}</span>
    <span class="money">{fmtNum(grocery.price)}</span>
  </div>
{/each}
