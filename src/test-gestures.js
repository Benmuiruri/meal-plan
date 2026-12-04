import { fireEvent } from '@testing-library/svelte';
import { vi } from 'vitest';

// needs fake timers: the hold fires after half a second
export async function press(el) {
  await fireEvent.pointerDown(el, { button: 0, isPrimary: true, clientX: 50, clientY: 50 });
  await vi.advanceTimersByTimeAsync(500);
}

// a full hold, the way a finger does it: press, wait, lift — and the lift sends a tap
export async function hold(el) {
  await press(el);
  await fireEvent.pointerUp(el);
  await fireEvent.click(el);
}
