// Fake Supabase clients shared by the test files.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// a controllable fake for db.client — the .update() and .upsert() chains saveWeek uses
export function fakeWeeksClient({ matchedRows = [{ id: 'w1' }], failWith = null, failUpsertWith = null,
                           restoredId = 'w1', delayMs = 0 } = {}) {
  const calls = [];
  return {
    calls,
    ops: (op) => calls.filter((c) => c.op === op),
    from() {
      const b = {
        op: null,
        update(payload) { b.op = 'update'; calls.push({ op: 'update', payload }); return b; },
        upsert(payload, opts) { b.op = 'upsert'; calls.push({ op: 'upsert', payload, opts }); return b; },
        eq: () => b,
        select: () => b,
        single: () => b,
        async then(resolve) {
          if (delayMs) await sleep(delayMs);
          if (b.op === 'upsert') {
            resolve(failUpsertWith
              ? { data: null, error: failUpsertWith }
              : { data: { id: restoredId }, error: null });
          } else {
            resolve(failWith ? { data: null, error: failWith } : { data: matchedRows, error: null });
          }
        },
      };
      return b;
    },
  };
}

// ── PGRST303 skew retry ────────────────────────────────────────────────
// node clock skew rejects a fresh token before the query runs — one delayed
// re-run must absorb it (seen live on first production sign-in)

// counts attempts across any select/insert chain; errors[i] fails attempt i
export function fakeRetryClient(errors, data = [{ id: 's1' }]) {
  const counter = { attempts: 0 };
  return {
    counter,
    from() {
      const b = {
        insert: () => b, select: () => b, single: () => b, eq: () => b, order: () => b,
        async then(resolve) {
          const error = errors[counter.attempts] ?? null;
          counter.attempts++;
          resolve(error ? { data: null, error } : { data, error: null });
        },
      };
      return b;
    },
  };
}

export const SKEW = { code: 'PGRST303', message: 'JWT issued at future' };

// intercept the retry's setTimeout so the test records the delay but never waits it out
export async function withInstantTimers(run) {
  const delays = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return realSetTimeout(fn, 0, ...rest); };
  try { await run(); } finally { globalThis.setTimeout = realSetTimeout; }
  return delays;
}

// ── meal photo upload ──────────────────────────────────────────────────
export function fakeStorageClient({ failWith = null } = {}) {
  const uploads = [];
  const removed = [];
  return {
    uploads,
    removed,
    storage: {
      from: (bucket) => ({
        upload: async (path, blob, opts) => {
          uploads.push({ bucket, path, blob, opts });
          return failWith ? { data: null, error: failWith } : { data: { path }, error: null };
        },
        remove: async (paths) => { removed.push({ bucket, paths }); return { data: null, error: null }; },
        // the URL shape supabase-js actually returns — the round-trip test
        // below pins that removeMealImage's parsing agrees with it
        getPublicUrl: (path) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
      }),
    },
  };
}

// ── save-the-week & history ────────────────────────────────────────────
// fake for every weeks-table path performSaveWeek exercises; `log` records
// the operation order
export function fakeWeeksReader({ latest = null, draft = null, saved = [], failWith = null, failSelect = false,
                           failStatusUpdate = false, flipZeroRows = false, delayMs = 0, hang = 0 } = {}) {
  const inserts = [];
  const filters = [];
  const log = [];
  const hung = [];
  let hangsLeft = hang;
  return {
    inserts,
    filters,
    log,
    // completes any requests parked by `hang`, so a test can drain its own timers
    release: () => hung.splice(0).forEach((f) => f()),
    from() {
      const q = { op: 'select', statusVal: null };
      const b = {
        select: () => b, maybeSingle: () => b, single: () => b,
        limit: (n) => { filters.push(['limit', n]); return b; },
        eq: (col, val) => { if (col === 'status') q.statusVal = val; filters.push(['eq', col, val]); return b; },
        order: (col, opts) => { filters.push(['order', col, opts?.ascending]); return b; },
        insert(payload) { q.op = 'insert'; inserts.push(payload); return b; },
        update(payload) { q.op = 'update'; q.payload = payload; return b; },
        async then(resolve) {
          if (delayMs) await sleep(delayMs);
          log.push(q.op === 'update' ? (q.payload?.status ? 'flip-status' : 'flush-week') : q.op);
          if (hangsLeft > 0) {
            hangsLeft--;
            hung.push(() => resolve({ data: [{ id: 'w1' }], error: null }));
            return;
          }
          if (failWith) return resolve({ data: null, error: failWith });
          if (q.op === 'update') {
            if (q.payload?.status && failStatusUpdate) return resolve({ data: null, error: failStatusUpdate });
            if (q.payload?.status && flipZeroRows) return resolve({ data: [], error: null });
            return resolve({ data: [{ id: 'w1' }], error: null });
          }
          if (q.op === 'insert') {
            return resolve({ data: { id: 'new-week', status: 'draft', ...inserts[inserts.length - 1] }, error: null });
          }
          if (failSelect) return resolve({ data: null, error: { message: 'select refused' } });
          // status=draft is the loader's resume query, status=saved is history
          resolve({ data: q.statusVal === 'draft' ? draft : q.statusVal === 'saved' ? saved : latest, error: null });
        },
      };
      return b;
    },
  };
}

// ── meal editing & archiving ───────────────────────────────────────────

// meals-table fake: records update payloads and their filters
export function fakeMealsTable({ rows = [{ id: 'm1', name: 'Steak' }], failWith = null } = {}) {
  const updates = [];
  return {
    updates,
    from() {
      const u = { payload: null, filters: [] };
      const b = {
        update(payload) { u.payload = payload; updates.push(u); return b; },
        eq(col, val) { u.filters.push([col, val]); return b; },
        select: () => b,
        async then(resolve) {
          resolve(failWith ? { data: null, error: failWith } : { data: rows, error: null });
        },
      };
      return b;
    },
  };
}

// archived meals must stay loaded: saved weeks resolve names through
// state.meals, so filtering them out of the query blanks past menus
export function fakeLibraryClient({ meals = [], staples = [] } = {}) {
  const tables = {};
  return {
    tables,
    from(name) {
      const t = (tables[name] = { filters: [] });
      const rows = name === 'meals' ? meals : staples;
      const b = {
        select: () => b,
        eq: (col, val) => { t.filters.push(['eq', col, val]); return b; },
        order: (col, opts) => { t.filters.push(['order', col, opts?.ascending]); return b; },
        async then(resolve) { resolve({ data: rows, error: null }); },
      };
      return b;
    },
  };
}

// ── delete a saved week ────────────────────────────────────────────────

export function fakeDeleteTable({ failWith = null } = {}) {
  const deletes = [];
  return {
    deletes,
    from(name) {
      const d = { table: name, filters: [] };
      const b = {
        delete() { deletes.push(d); return b; },
        eq(col, val) { d.filters.push([col, val]); return b; },
        async then(resolve) { resolve(failWith ? { data: null, error: failWith } : { data: null, error: null }); },
      };
      return b;
    },
  };
}

// ── every added grocery item is a staple ───────────────────────────────

export function fakeStaplesTable({ failWith = null } = {}) {
  const inserts = [];
  return {
    inserts,
    from(name) {
      const b = {
        insert(payload) { inserts.push({ table: name, payload }); return b; },
        select: () => b,
        single: () => b,
        async then(resolve) {
          resolve(failWith
            ? { data: null, error: failWith }
            : { data: { id: 's9', last_price: null, ...inserts.at(-1).payload }, error: null });
        },
      };
      return b;
    },
  };
}
