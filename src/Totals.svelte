<script>
  import { Tween, prefersReducedMotion } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { computeTotals, budgetTone, fmtKsh } from './domain.js';

  let { week } = $props();

  const totals = $derived(computeTotals(week));
  // Remaining counts its way to a new amount instead of jumping
  const counting = new Tween(0, { duration: 350, easing: cubicOut });
  let before = null;
  $effect(() => {
    const now = totals.remaining;
    // nothing to count from or to, or the phone asks for less motion: jump
    const jump = before == null || now == null || prefersReducedMotion.current;
    counting.set(now ?? 0, jump ? { duration: 0 } : undefined);
    before = now;
  });
  const remaining = $derived(
    totals.remaining == null ? null
      : counting.current === totals.remaining ? totals.remaining
        : Math.round(counting.current),
  );
</script>

<div class="totals" data-tone={budgetTone(totals)}>
  <div class="totals-inner">
    <div class="t-block">
      <div class="t-label">Total</div>
      <div class="t-num">{fmtKsh(totals.total)}</div>
    </div>
    <div class="t-block">
      <div class="t-label">Remaining</div>
      <div class="t-num t-big">{fmtKsh(remaining)}</div>
    </div>
  </div>
</div>
