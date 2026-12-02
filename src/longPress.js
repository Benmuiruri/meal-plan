const HOLD_MS = 500;

let press = null; // { x, y, timer } while a hold is possible
let held = false; // a hold fired — the tap that ends it is the same gesture

function cancel() {
  if (press) clearTimeout(press.timer);
  press = null;
}

// These watch the whole page. A hold opens a sheet over the element, so the
// tap that ends the hold can land anywhere — it must die before it closes that sheet.
document.addEventListener('pointerdown', (event) => {
  // primary only: a second finger must not forget the first finger's hold
  if (event.isPrimary) held = false;
  cancel(); // any new touch ends a waiting hold — two fingers is not a hold
}, true);
document.addEventListener('pointermove', (event) => {
  // fingers jitter in place — only a scroll-sized move breaks the hold
  if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12) cancel();
});
document.addEventListener('pointerup', cancel);
document.addEventListener('pointercancel', cancel);
document.addEventListener('click', (event) => {
  if (!held) return;
  held = false;
  event.preventDefault();
  event.stopPropagation();
}, true);

// Use on an element: holding it (or a right-click, which is how Android
// reports a hold) calls onHold. A part marked data-no-hold keeps its own hold.
export function longPress(node, onHold) {
  const keepsItsHold = (event) => event.target.closest('[data-no-hold]');
  function start(event) {
    if (keepsItsHold(event)) return;
    if (event.button !== 0) return; // right-button holds arrive as contextmenu
    press = {
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => { held = true; onHold(); }, HOLD_MS),
    };
  }
  function menu(event) {
    if (keepsItsHold(event)) return;
    event.preventDefault();
    onHold();
  }
  node.addEventListener('pointerdown', start);
  node.addEventListener('contextmenu', menu);
  return {
    destroy() {
      node.removeEventListener('pointerdown', start);
      node.removeEventListener('contextmenu', menu);
    },
  };
}
