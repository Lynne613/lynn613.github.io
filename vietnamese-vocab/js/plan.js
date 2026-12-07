// What today holds, as pure functions: due cards first, then new words; choices for the listening quiz; extra practice.
// Rules: docs/cards/P036-vocab-web.md (ports P033/P034's VocabQueue.swift).
import { dayOf, DAY_MS } from './day.js';
import { key, isDue, AGAIN, HARD } from './sched.js';
import { overlaps } from './text.js';
import { rng, shuffle, hash32 } from './rand.js';

export const LEVELS = ['A1', 'A2', 'B1'];
export const NEW_CHOICES = [5, 10, 15, 20];
export const REVIEW_SOFT_CAP = 100; // after this many reviews the page says it is fine to stop
export const GROUP = 5;
export const SPELL_WINS = 2, SPELL_STABILITY = 21; // days
export const EXTRA_ROUND = 10, MISTAKE_DAYS = 7;
const INTRO = new Set(['quiz', 'guess']);

/**
 * The list without the words the learner ticked in the library ("不再出現"): no new word, review, extra practice or
 * choice is taken from them. Their memories are kept, so unticking brings a word back where it was. byID stays whole.
 */
export function activeList(list, skip) {
  if (!skip?.size) return list;
  const keep = item => !skip.has(item.id);
  const byLevel = {};
  for (const [level, items] of Object.entries(list.byLevel)) byLevel[level] = items.filter(keep);
  return { items: list.items.filter(keep), byID: list.byID, byLevel };
}

/** The spelling card joins after two right scheduled reading reviews and 21 days of stability. Not for Southern-only words. */
export const spellReady = (item, r) => item.region !== 'south' && !!r && r.wins >= SPELL_WINS && r.s >= SPELL_STABILITY;

/** What was answered today, from the records. */
export function todayCounts(records, now) {
  const today = dayOf(now), answered = new Set();
  let reviewed = 0, introduced = 0;
  for (const rec of records) {
    if (!rec.counted || dayOf(rec.time) !== today) continue;
    answered.add(rec.item);
    if (INTRO.has(rec.kind)) introduced++; else reviewed++;
  }
  return { answered, reviewed, introduced };
}

/**
 * Cards due now, most overdue first, then in study order. A word shows one card a day: nothing more once either of its
 * cards was answered today, and the reading card first when both are due. Stored due days are not changed.
 */
export function dueCards(list, mems, now, answered = new Set()) {
  const today = dayOf(now), due = [];
  for (const item of list.items) {
    if (answered.has(item.id)) continue;
    const r = mems.get(key(item.id, 'r'));
    if (!r) continue;
    const p = mems.get(key(item.id, 'p'));
    const pDue = p ? isDue(p, now) : spellReady(item, r);
    const pDay = p ? p.due : today;
    if (isDue(r, now) && (!pDue || r.due <= pDay)) due.push({ item, card: 'r', due: r.due });
    else if (pDue) due.push({ item, card: 'p', due: pDay });
  }
  return due.sort((a, b) => a.due - b.due || a.item.index - b.item.index);
}

/** New words a day: newPerDay x (1 - load / (10 x newPerDay)), where load is today's due cards, answered ones included. */
export const newQuota = (newPerDay, load) => Math.max(0, Math.round(newPerDay * (1 - load / (10 * newPerDay))));

/** Two words that should not be learnt in the same group of five: overlapping meanings, or the same letters without marks. */
export const confusable = (a, b) => a.key === b.key || overlaps(a.parts, b.parts);

/**
 * The next `count` words not started yet, from `startLevel` on, in groups of five. A group takes the first word that is
 * not confusable with its members, preferring a new topic within the next few words; skipped words come back later.
 */
export function newWords(list, mems, count, startLevel = 'A1') {
  if (count <= 0) return [];
  const levels = [startLevel, ...LEVELS.filter(l => l !== startLevel)];
  const pool = [];
  for (const level of levels) {
    for (const item of list.byLevel[level] ?? []) {
      if (!mems.has(key(item.id, 'r'))) pool.push(item);
      if (pool.length >= count + 15) break;
    }
    if (pool.length >= count + 15) break;
  }
  const groups = [];
  let group = [], taken = 0;
  while (taken < count && pool.length) {
    const fits = i => !group.some(g => confusable(g, pool[i]));
    const near = Math.min(pool.length, 6);
    let pick = -1;
    for (let i = 0; i < near && pick < 0; i++) if (fits(i) && !group.some(g => g.topic === pool[i].topic)) pick = i;
    for (let i = 0; i < pool.length && pick < 0; i++) if (fits(i)) pick = i;
    if (pick < 0) pick = 0;
    group.push(pool.splice(pick, 1)[0]);
    taken++;
    if (group.length === GROUP) { groups.push(group); group = []; }
  }
  if (group.length) groups.push(group);
  return groups;
}

/** Today's plan, fixed when a round starts. */
export function todayPlan({ list, mems, records, now, newPerDay = 10, startLevel = 'A1' }) {
  const counts = todayCounts(records, now);
  const reviews = dueCards(list, mems, now, counts.answered);
  const load = reviews.length + counts.reviewed;
  const quota = newQuota(newPerDay, load);
  const newCount = Math.max(0, quota - counts.introduced);
  const groups = newWords(list, mems, newCount, startLevel);
  const newItems = groups.flat();
  return { day: dayOf(now), reviews, groups, newItems, quota, newPerDay, load, reviewedToday: counts.reviewed,
    introducedToday: counts.introduced, reduced: quota < newPerDay };
}

// MARK: Listening quiz choices (P033)

export const quizSeed = (id, day, round = 0) => hash32(`${id}|${day}${round ? `|extra${round}` : ''}`);

/** Three other words whose meanings share nothing with the answer or each other; same level and part of speech first. */
export function distractors(item, list, seed, count = 3) {
  const rand = rng(seed);
  const clash = (a, b) => a.id === b.id || a.word === b.word || a.meaning === b.meaning || overlaps(a.parts, b.parts);
  let pool = (list.byLevel[item.level] ?? []).filter(x => !clash(x, item));
  if (pool.length < count * 4) pool = pool.concat(list.items.filter(x => x.level !== item.level && !clash(x, item)));
  pool = shuffle(pool, rand);
  const chosen = [];
  for (const c of [...pool.filter(x => x.pos === item.pos), ...pool.filter(x => x.pos !== item.pos)]) {
    if (chosen.length >= count) break;
    if (!chosen.some(x => clash(x, c))) chosen.push(c);
  }
  return chosen;
}

/** The answer and its distractors in a fixed order for that seed. */
export const options = (item, list, seed) => shuffle([item, ...distractors(item, list, seed)], rng(seed ^ 0xa5a5a5a5));

// MARK: Extra practice (P034): never changes the schedule

/** Finished extra rounds today per word: each round ends with one right answer per word. */
export function extraRounds(records, now) {
  const today = dayOf(now), rounds = new Map();
  for (const rec of records) {
    if (rec.kind === 'extra' && rec.rating !== AGAIN && dayOf(rec.time) === today) rounds.set(rec.item, (rounds.get(rec.item) ?? 0) + 1);
  }
  return rounds;
}

/**
 * Words a set can practise now: fewest rounds today first, then the set's own order. Never a word not learnt yet,
 * nor one with a card due today. set: {kind: 'today'} | {kind: 'mistakes'} | {kind: 'group', level?, topic?}.
 */
export function extraCandidates(set, { list, mems, records, now }) {
  const today = dayOf(now);
  const dueToday = new Set(dueCards(list, mems, now).map(d => d.item.id));
  const learned = list.items.filter(it => mems.has(key(it.id, 'r')) && !dueToday.has(it.id));
  const order = new Map(); // smaller first
  if (set.kind === 'today') {
    for (const rec of records) {
      if (rec.counted && INTRO.has(rec.kind) && dayOf(rec.time) === today && !order.has(rec.item)) order.set(rec.item, rec.time);
    }
  } else if (set.kind === 'mistakes') {
    const since = now - MISTAKE_DAYS * DAY_MS;
    for (const rec of records) {
      if (rec.rating === AGAIN && rec.kind !== 'guess' && rec.time > since && rec.time <= now) order.set(rec.item, Math.min(order.get(rec.item) ?? Infinity, -rec.time));
    }
  } else {
    for (const it of learned) if ((!set.level || it.level === set.level) && (!set.topic || it.topic === set.topic)) order.set(it.id, it.index);
  }
  const rounds = extraRounds(records, now);
  return learned.filter(it => order.has(it.id))
    .sort((a, b) => (rounds.get(a.id) ?? 0) - (rounds.get(b.id) ?? 0) || order.get(a.id) - order.get(b.id) || a.index - b.index);
}

export const extraRound = (set, ctx) => extraCandidates(set, ctx).slice(0, EXTRA_ROUND);

/** Rating for a typed spelling answer (see match.js): right -> good; near or only marks wrong -> hard; else again. */
export const typedRating = verdict => verdict === 'right' ? 3 : (verdict === 'near-fixed' || verdict === 'tone' || verdict === 'marks') ? HARD : AGAIN;
