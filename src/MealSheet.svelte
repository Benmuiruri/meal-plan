<script>
  import { KIND_FOR_TAB } from './domain.js';
  import { state as app } from './store.svelte.js';
  import { addMeal, editMeal, archiveMeal, restoreMeal, closeAddSheet, closeEditSheet } from './meals.js';

  // the meal being edited, or nothing when this is the Add sheet
  let { meal = null } = $props();

  let name = $state(app.editId ? app.editName : app.addName);
  let files = $state();
  let nameBox;

  const kind = $derived(meal ? meal.kind : KIND_FOR_TAB[app.pickTab]);
  const close = () => (meal ? closeEditSheet() : closeAddSheet());

  $effect(() => nameBox.focus());

  function submit(event) {
    event.preventDefault();
    if (meal) editMeal(name, files?.[0]);
    else addMeal(name, files?.[0]);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="sheet-backdrop" onclick={close}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-label={meal ? `Edit ${meal.name}` : `Add a ${kind}`}>
  <h3>{meal ? 'Edit' : 'New'} {kind}</h3>
  <form onsubmit={submit}>
    <input class="field" type="text" name="name" placeholder="Name" required maxlength="80" autocomplete="off"
      bind:value={name} bind:this={nameBox}>
    <label class="field field-file">
      <span>{meal ? 'New photo (optional — keeps the current one)' : 'Photo (optional)'}</span>
      <input type="file" name="image" accept="image/*" bind:files>
    </label>
    <div class="row-btns">
      <button type="button" class="btn-quiet" onclick={close}>Cancel</button>
      <button type="submit" class="btn-primary" disabled={app.mealSaving}>{meal ? 'Save' : 'Add'}</button>
    </div>
    {#if meal?.archived}
      <button type="button" class="btn-restore" disabled={app.mealSaving} onclick={() => restoreMeal(meal.id)}>Restore to the picking grid</button>
    {:else if meal}
      <button type="button" class="btn-archive" onclick={archiveMeal}>Archive — hide from new menus</button>
    {/if}
    {#if app.errorMsg}
      <p class="error" style="color:var(--tomato);font-size:13px;font-weight:600;margin-top:10px">{app.errorMsg}</p>
    {/if}
  </form>
</div>
