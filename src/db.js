import { CONFIG } from './config.js';
import { SEED_MAINS, SEED_BREAKFASTS, SEED_STAPLES, TINTS, nextDraftStart } from './domain.js';

// The one spelling of the bucket's public URL shape — seeding builds with it,
// removeMealImage parses with it, a test pins getPublicUrl agrees with both.
const MEAL_IMAGES_PUBLIC = '/storage/v1/object/public/meal-images/';

// Only PostgREST-shaped codes (PGRST*** / 5-char SQLSTATE) prove the server
// answered — postgrest-js forwards transport errors' own codes ('', or 20).
export const isServerRejection = (err) =>
  typeof err?.code === 'string' && /^(PGRST\d+|[0-9A-Z]{5})$/.test(err.code);

export const db = {
  client: null,

  // archived meals load too: saved weeks resolve names through state.meals,
  // so dropping them here would blank every past menu they cooked
  async loadLibrary() {
    const [meals, staples] = await Promise.all([
      this.client.from('meals').select('*').order('created_at'),
      this.client.from('staples').select('*').order('sort_order'),
    ]);
    if (meals.error) throw meals.error;
    if (staples.error) throw staples.error;
    return { meals: meals.data, staples: staples.data };
  },

  async seedMeals(userId) {
    const img = (f) => f ? `${CONFIG.SUPABASE_URL}${MEAL_IMAGES_PUBLIC}${f}` : null;
    const rows = [
      ...SEED_MAINS.map((m, i) => ({ user_id: userId, name: m.name, kind: 'main', tint: TINTS[i % TINTS.length], image_url: img(m.img) })),
      ...SEED_BREAKFASTS.map((m, i) => ({ user_id: userId, name: m.name, kind: 'breakfast', tint: TINTS[(i + 2) % TINTS.length], image_url: img(m.img) })),
    ];
    const { data, error } = await this.client.from('meals').insert(rows).select();
    if (error) throw error;
    return data;
  },

  async seedStaples(userId) {
    const rows = SEED_STAPLES.map((s, i) => ({
      user_id: userId, name: s.name, last_price: s.price ?? null, sort_order: i,
    }));
    const { data, error } = await this.client.from('staples').insert(rows).select();
    if (error) throw error;
    return data;
  },

  async addStaple(userId, { name, sort_order }) {
    const { data, error } = await this.client.from('staples')
      .insert({ user_id: userId, name, sort_order }).select().single();
    if (error) throw error;
    return data;
  },

  // zero matched rows is success, like deleteWeek — the skew re-run stays safe
  async deleteStaple(stapleId) {
    const { error } = await this.client.from('staples').delete().eq('id', stapleId);
    if (error) throw error;
  },

  // The draft wins wherever it sits: the week picker can repoint it BEHIND a
  // saved week, so "the newest row" is not "the draft". No draft at all — the
  // newest saved week anchors the next one.
  async loadActiveWeek(userId, todayMonday) {
    const draft = await this.client.from('weeks').select('*')
      .eq('status', 'draft')
      .order('week_start', { ascending: false }).limit(1).maybeSingle();
    if (draft.error) throw draft.error;
    if (draft.data) return draft.data;
    const latest = await this.client.from('weeks').select('*')
      .order('week_start', { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw latest.error;
    const start = latest.data ? nextDraftStart(latest.data.week_start, todayMonday) : todayMonday;
    const created = await this.client.from('weeks')
      .insert({ user_id: userId, week_start: start }).select().single();
    if (created.error) throw created.error;
    return created.data;
  },

  async markWeekSaved(weekId) {
    const { data, error } = await this.client.from('weeks')
      .update({ status: 'saved' }).eq('id', weekId).select('id');
    if (error) throw error;
    if (!data || data.length === 0) {
      // known outcome: zero rows matched, nothing flipped — flagged retryable
      // because a retry's flush self-heals the vanished row first
      const gone = new Error("this week's record vanished — retrying restores it");
      gone.weekRowGone = true;
      throw gone;
    }
  },

  async listSavedWeeks() {
    const { data, error } = await this.client.from('weeks').select('*')
      .eq('status', 'saved').order('week_start', { ascending: false });
    if (error) throw error;
    return data;
  },

  // zero matched rows is success (no error from PostgREST) — an
  // already-gone week keeps the skew-retry re-run safe
  async deleteWeek(weekId) {
    const { error } = await this.client.from('weeks').delete().eq('id', weekId);
    if (error) throw error;
  },

  async saveWeek(week) {
    const payload = {
      week_start: week.week_start, // the picker can repoint a draft
      budget: week.budget,
      picks: week.picks,
      days: week.days,
      groceries: week.groceries,
    };
    const { data, error } = await this.client.from('weeks')
      .update(payload).eq('id', week.id).select('id');
    if (error) throw error;
    if (data && data.length > 0) return;
    // zero rows matched = the row is gone — restore it. Conflict on the
    // natural key: another device may have recreated the week under a new id.
    if (!week.user_id || !week.week_start || !week.status) {
      // a local, permanent condition — retrying can never fix it, so it must
      // not be dressed up as a connection problem
      const incomplete = new Error('week row incomplete — cannot restore');
      incomplete.permanent = true;
      throw incomplete;
    }
    const { data: restored, error: restoreError } = await this.client.from('weeks')
      .upsert({
        user_id: week.user_id,
        week_start: week.week_start,
        status: week.status,
        ...payload,
      }, { onConflict: 'user_id,week_start' })
      .select('id').single();
    if (restoreError) throw restoreError;
    week.id = restored.id; // adopt the canonical row, whoever created it
  },

  async addMeal(userId, { name, kind, image_url, tint }) {
    const { data, error } = await this.client.from('meals')
      .insert({ user_id: userId, name, kind, image_url, tint }).select().single();
    if (error) throw error;
    return data;
  },

  async updateMeal(mealId, fields) {
    const { data, error } = await this.client.from('meals')
      .update(fields).eq('id', mealId).select();
    if (error) throw error;
    if (!data || data.length === 0) throw new Error('that meal no longer exists — reload to resync');
    return data[0];
  },

  // The object name is a fresh uuid per attempt — never the user's filename,
  // and a skew-retry re-run can't collide with a half-finished earlier upload.
  async uploadMealImage(blob) {
    const path = `${crypto.randomUUID()}.jpg`;
    const { error } = await this.client.storage.from('meal-images')
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (error) throw error;
    return this.client.storage.from('meal-images').getPublicUrl(path).data.publicUrl;
  },

  // Reclaims the object when the meal insert it was uploaded for fails.
  async removeMealImage(publicUrl) {
    const path = publicUrl.split(MEAL_IMAGES_PUBLIC)[1];
    if (!path) throw new Error(`not a meal-images public url: ${publicUrl}`);
    await this.client.storage.from('meal-images').remove([path]);
  },
};

// Supabase node clock skew can reject a fresh token as "issued at future";
// the message is the discriminator (PGRST303 alone also covers expired).
// Re-running the whole method is safe only while every db method stays
// idempotent — new methods must keep that property or opt out of the wrap.
const SKEW_RETRY_MS = 2000;
async function withSkewRetry(run) {
  try {
    return await run();
  } catch (err) {
    const skewRejected = err?.code === 'PGRST303' && /issued at future/i.test(err?.message ?? '');
    if (!skewRejected) throw err;
    await new Promise((resolve) => setTimeout(resolve, SKEW_RETRY_MS));
    return run();
  }
}
for (const [name, method] of Object.entries(db)) {
  if (typeof method !== 'function') continue;
  db[name] = function (...args) { return withSkewRetry(() => method.apply(this, args)); };
}
