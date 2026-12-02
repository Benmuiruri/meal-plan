<script>
  import { state as app, settleConfirm } from './store.svelte.js';

  let cancelButton = $state();
  let answerButton = $state();

  // a question starts on Cancel, the safe answer; a notice has only Okay
  $effect(() => {
    if (app.confirm) (cancelButton ?? answerButton)?.focus();
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="sheet-backdrop is-top" onclick={() => settleConfirm(false)}></div>
<div class="sheet is-top" role="dialog" aria-modal="true" aria-label={app.confirm.title}>
  <h3>{app.confirm.title}</h3>
  <p class="confirm-body">{app.confirm.body}</p>
  <div class="row-btns">
    {#if !app.confirm.notice}
      <button type="button" class="btn-quiet" bind:this={cancelButton} onclick={() => settleConfirm(false)}>Cancel</button>
    {/if}
    <button type="button" class="btn-primary" bind:this={answerButton} onclick={() => settleConfirm(true)}>{app.confirm.confirmLabel}</button>
  </div>
</div>
