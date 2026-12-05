// The only file that imports ts-fsrs 5.4.2 (FSRS-6, MIT): default weights, retention 0.9, no short-term steps, no fuzz.
// FSRS counts days between UTC dates, so it gets wall-clock times (day.js) and counts study days. The due day is ours:
// the answer's study day plus the scheduled days. ts-fsrs's own due is never stored.
import { fsrs, generatorParameters, createEmptyCard } from '../lib/ts-fsrs.js';
import { wall, dayOf } from './day.js';

const F = fsrs(generatorParameters({ request_retention: 0.9, enable_short_term: false, enable_fuzz: false }));

export const AGAIN = 1, HARD = 2, GOOD = 3, EASY = 4;
export const FIRST_GAP_MS = 8 * 36e5; // a new word's first review: the next study day and at least 8 hours later
export const key = (item, card) => `${item}|${card}`; // card: 'r' reading (Vietnamese to Chinese), 'p' spelling

/**
 * A card's memory: s stability, d difficulty, reps, lapses, state, sd scheduled days, last (ms), due (study day),
 * after (ms, first review only), wins (scheduled reading reviews answered right, the intro excluded).
 */
function toCard(m) {
  const last = new Date(wall(m.last));
  return { due: last, stability: m.s, difficulty: m.d, elapsed_days: 0, scheduled_days: m.sd, reps: m.reps,
    lapses: m.lapses, learning_steps: 0, state: m.state, last_review: last };
}

/** The memory after one counted answer. `first` fixes the first review of a word learnt in the intro quiz. */
export function step(prev, rating, time, { first = false } = {}) {
  const now = new Date(wall(time));
  const card = F.next(prev ? toCard(prev) : createEmptyCard(now), now, rating).card;
  const day = dayOf(time);
  const m = { s: card.stability, d: card.difficulty, reps: card.reps, lapses: card.lapses, state: card.state,
    sd: card.scheduled_days, last: time, due: day + Math.round(card.scheduled_days) };
  if (first) { m.due = day + 1; m.after = time + FIRST_GAP_MS; }
  return m;
}

/** Applies one counted record (see store.js for its fields). */
export function apply(prev, rec) {
  const m = step(prev, rec.rating, rec.time, { first: !prev && rec.kind === 'quiz' });
  m.wins = (prev?.wins ?? 0) + (rec.kind === 'recall' && rec.rating >= HARD ? 1 : 0);
  return m;
}

/** Every memory from the records. Only the first counted answer of a card on a study day counts. */
export function replay(records) {
  const mems = new Map(), seen = new Set();
  const sorted = [...records].sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const rec of sorted) {
    if (!rec.counted) continue;
    const k = key(rec.item, rec.card), once = `${k}@${dayOf(rec.time)}`;
    if (seen.has(once)) continue;
    seen.add(once);
    mems.set(k, apply(mems.get(k), rec));
  }
  return mems;
}

export const isDue = (m, now) => dayOf(now) >= m.due && !(m.after > now);

/** The model's chance of recalling the card now, counting study days like the scheduler. */
export const recallChance = (m, now) => F.forgetting_curve(Math.max(0, dayOf(now) - dayOf(m.last)), m.s);

/** Days until due for each rating, for tests and the "next review" line. */
export function preview(prev, time) {
  return [AGAIN, HARD, GOOD, EASY].map(r => step(prev, r, time).due - dayOf(time));
}
