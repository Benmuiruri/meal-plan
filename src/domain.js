export const DAY_KEYS  = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_NAMES = { mon:'Monday', tue:'Tuesday', wed:'Wednesday', thu:'Thursday', fri:'Friday', sat:'Saturday', sun:'Sunday' };
export const TINTS = ['#1B5B9E', '#E23E2C', '#2E7D46', '#F2B21B'];
export const PICK_TARGET = 7;
// the one mapping from pick tab to meal kind — the sheet's label and the kind
// its submit inserts must never be derived separately
export const KIND_FOR_TAB = { mains: 'main', breakfasts: 'breakfast' };

// img names an object in the public meal-images Storage bucket, so a fresh
// seed produces the same illustrated library that production carries.
export const SEED_MAINS = [
  { name: 'Chapo + chicken stew' },
  { name: 'Rice biriani' },
  { name: 'Chapo + maini stew' },
  { name: 'Fish fillet' },
  { name: 'Meat balls' },
  { name: 'Tumbukiza + chapo' },
  { name: 'Steak' },
  { name: 'Pasta salad',   img: 'pasta-salad.jpg' },
  { name: 'Potato salad' },
  { name: 'Noodles' },
  { name: 'Matoke',        img: 'matoke.jpg' },
  { name: 'Cheesy hot dogs' },
  { name: 'Ugali + beef',  img: 'ugali-beef.jpg' },
  { name: 'Ugali + mbuzi', img: 'ugali-mbuzi.jpg' },
];
export const SEED_BREAKFASTS = [
  { name: 'Weetabix',                    img: 'weetabix.jpg' },
  { name: 'Fried egg + nduma + avocado', img: 'fried-egg-nduma-avocado.jpg' },
  { name: 'Oats',                        img: 'oats.jpg' },
  { name: 'Uji + peanuts',               img: 'uji-peanuts.jpg' },
  { name: 'Boiled maize + egg',          img: 'boiled-maize-egg.jpg' },
  { name: 'Liver + vegetables',          img: 'mixed-vegetables.jpg' },
  { name: 'Mandizi + vegetables',        img: 'mixed-vegetables.jpg' },
  { name: 'Mushroom + scrambled',        img: 'mushroom-scrambled.jpg' },
  { name: 'Bone soup + buns',            img: 'bone-soup-buns.jpg' },
  { name: 'Pumpkin soup + buns',         img: 'pumpkin-soup-buns.jpg' },
  { name: 'Butter soup + buns',          img: 'butter-soup-buns.jpg' },
  { name: 'Smoothie + cake',             img: 'smoothie-cake.jpg' },
  { name: 'Grape salad',                 img: 'grape-salad.jpg' },
  { name: 'Cornflakes + egg',            img: 'cornflakes-egg.jpg' },
  { name: 'Mbaazi + mahamri',            img: 'mbaazi-mahamri.jpg' },
];
export const SEED_STAPLES = [
  { name: 'Maize',        price: 50 },
  { name: 'Eggs',         price: 100 },
  { name: 'Beans' },
  { name: 'Carrots' },
  { name: 'Spinach' },
  { name: 'Bell peppers' },
  { name: 'Lettuce' },
  { name: 'Chicken',      price: 400 },
  { name: 'Pork',         price: 350 },
  { name: 'Beef',         price: 200 },
  { name: 'Fruits' },
];

export const fmtNum = (n) => n == null ? '—'
  : Number(n).toLocaleString('en-KE', { maximumFractionDigits: 2 });
export const fmtKsh = (n) => n == null ? '—' : `KSh ${fmtNum(n)}`;

// '' → null (cleared); invalid or negative → undefined (rejected, keep old value)
export function parseMoney(raw) {
  const s = String(raw).trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
}

export function currentMonday() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Any date belongs to the week of its Monday — Sunday closes a week, it
// never opens the next one.
export function mondayOf(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export const fmtDate = (iso) => new Date(iso + 'T00:00:00Z')
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/* ---------- routing — hash-based so the phone's back button behaves ---------- */
const ROUTES = ['pick', 'week', 'budget', 'summary', 'history'];

// '#/history/2026-08-10' → { route: 'history', detail: '2026-08-10' };
// anything unroutable falls back to the pick screen
export function currentRoute() {
  const m = location.hash.match(/^#\/(\w+)(?:\/([\d-]+))?/);
  const route = ROUTES.includes(m?.[1]) ? m[1] : 'pick';
  return { route, detail: route === 'history' ? m?.[2] ?? null : null };
}

// A request behind a gate that walls off an inert background must not run
// forever, or a reload is the only way out. Abandoning is not cancelling —
// timedOut marks an outcome only a resync can settle.
export const MEAL_REQUEST_CEILING_MS = 15000;
export function withCeiling(promise, ms = MEAL_REQUEST_CEILING_MS) {
  let timer;
  const ceiling = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const slow = new Error('it took too long to answer');
      slow.timedOut = true;
      reject(slow);
    }, ms);
  });
  return Promise.race([promise, ceiling]).finally(() => clearTimeout(timer));
}

export function picksComplete(week) {
  return week.picks.mains.length === PICK_TARGET
      && week.picks.breakfasts.length === PICK_TARGET;
}

// A menu is ready to show and save at 7/7, or earlier once the user has said
// "this is enough — the empty days are leftovers" (picks.confirmed rides the
// picks JSONB, so it persists without a schema change). The confirm only
// counts while something is still picked: emptied picks re-lock the menu, or
// Summary would offer to save an all-dash board.
export function menuReady(week) {
  const anyPicked = week.picks.mains.length + week.picks.breakfasts.length > 0;
  return picksComplete(week) || (anyPicked && week.picks.confirmed === true);
}

// Drop unpicked meals, dedupe, backfill from picks in order. Lunch overrides
// are the user's own words, not picks — they ride along untouched.
export function reconcileDays(picks, days) {
  const out = {};
  for (const k of DAY_KEYS) {
    out[k] = { breakfast: days?.[k]?.breakfast ?? null, dinner: days?.[k]?.dinner ?? null };
    if (days?.[k]?.lunch) out[k].lunch = days[k].lunch;
  }
  const slots = [['breakfast', picks.breakfasts], ['dinner', picks.mains]];
  for (const [slot, list] of slots) {
    const valid = new Set(list);
    const used = new Set();
    for (const k of DAY_KEYS) {
      const id = out[k][slot];
      if (id && (!valid.has(id) || used.has(id))) out[k][slot] = null;
      if (out[k][slot]) used.add(out[k][slot]);
    }
    const queue = list.filter((id) => !used.has(id));
    for (const k of DAY_KEYS) {
      if (!out[k][slot] && queue.length) out[k][slot] = queue.shift();
    }
  }
  return out;
}

export function swapSlots(days, slot, dayA, dayB) {
  // copied by hand: structuredClone refuses Svelte state
  const out = Object.fromEntries(Object.entries(days).map(([day, slots]) => [day, { ...slots }]));
  [out[dayA][slot], out[dayB][slot]] = [out[dayB][slot], out[dayA][slot]];
  return out;
}

// Monday has no day before
export const dayBefore = (dayKey) => DAY_KEYS[DAY_KEYS.indexOf(dayKey) - 1];

// Lunch defaults to the previous day's dinner (Monday has none) and is only
// stored when the user types their own — { custom } beats { mealId }.
export function lunchFor(days, dayKey) {
  const custom = days?.[dayKey]?.lunch;
  if (custom) return { custom };
  const id = days?.[dayBefore(dayKey)]?.dinner;
  return id ? { mealId: id } : null;
}

export function computeTotals(week) {
  const total = Math.round(week.groceries.reduce((sum, g) => sum + (g.price ?? 0), 0) * 100) / 100;
  const budget = week.budget;
  const remaining = budget == null ? null : Math.round((budget - total) * 100) / 100;
  return { total, budget, remaining };
}

export function budgetTone({ budget, remaining }) {
  if (remaining == null) return 'plain';
  if (remaining < 0) return 'red';
  if (budget > 0 && remaining < budget * 0.1) return 'amber';
  return 'green';
}

// The draft that follows a saved week: the week after it when saved on time,
// the coming Monday when the saved week had gone stale in between.
export function nextDraftStart(savedStart, todayMonday) {
  const following = addDays(savedStart, 7);
  return following > todayMonday ? following : todayMonday; // ISO compares lexically
}
