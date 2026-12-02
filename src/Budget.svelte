<script>
  import { parseMoney } from './domain.js';
  import { state as app } from './store.svelte.js';
  import { setBudget, setPrice, selectStaple, removeStaple, addGroceryItem } from './budget.js';
  import { longPress } from './longPress.js';
  import Totals from './Totals.svelte';

  const groceryFor = (staple) => app.week.groceries.find((g) => g.stapleId === staple.id);

  // Shows an amount in a money box, unless the box already says it:
  // rewriting "2500.0" as "2500" would eat the decimal point on the way to "2500.05".
  function showAmount(box, amount) {
    const show = (value) => {
      if (parseMoney(box.value) !== (value ?? null)) box.value = value ?? '';
    };
    show(amount);
    return { update: show };
  }

  async function addItem(event) {
    event.preventDefault();
    const { name, price } = event.target.elements;
    if (await addGroceryItem(name.value, price.value)) {
      event.target.reset();
      name.focus();
    }
  }
</script>

<div class="screen">
  <h2 class="screen-title">Budget</h2>
  <div class="budget-head">
    <label for="budget-input">To spend this week</label>
    <div class="budget-amount">
      <span class="cur">KSh</span>
      <input id="budget-input" type="number" inputmode="decimal" min="0" step="any" placeholder="0"
        use:showAmount={app.week.budget} oninput={(event) => setBudget(event.target.value)}>
    </div>
  </div>

  <p class="list-title">Staples</p>
  <p class="list-hint">Hold a staple to remove it.</p>
  {#each app.staples as staple (staple.id)}
    {@const grocery = groceryFor(staple)}
    <div class="g-row" data-staple={staple.id} use:longPress={() => removeStaple(staple.id)}>
      <label class="tick">
        <input type="checkbox" checked={!!grocery} onchange={(event) => selectStaple(staple.id, event.target.checked)}>
        <span class="box">✓</span>
      </label>
      <span class="g-name">{staple.name}</span>
      <!-- data-no-hold: holding a number box is how a phone pastes, so it must not ask to remove the staple -->
      <input class="g-price" type="number" inputmode="decimal" min="0" step="any" placeholder="—"
        disabled={!grocery} use:showAmount={grocery?.price}
        oninput={(event) => setPrice(grocery.id, event.target.value)} data-no-hold>
    </div>
  {/each}

  <form class="add-item" onsubmit={addItem}>
    <input type="text" name="name" placeholder="Add an item" maxlength="80" autocomplete="off">
    <input type="number" name="price" inputmode="decimal" min="0" step="any" placeholder="KSh">
    <button type="submit" disabled={app.stapleSaving}>Add</button>
  </form>

  <Totals week={app.week} />
</div>
