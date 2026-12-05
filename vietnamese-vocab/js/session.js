// One practice round as a queue of steps, without any screen. The page shows `current`, calls one answer method,
// and saves the records it returns. Rules: docs/cards/P036-vocab-web.md ("學習流程").
import { AGAIN, GOOD, EASY } from './sched.js';

export const RETRY_GAP = 3; // a missed card comes back after 3 others

/**
 * steps: recall | spell (scheduled cards), guess -> check | intro (new words), quizzes (a marker that becomes the
 * group's listening quiz), quiz, extra (extra practice, never counted).
 */
export class Round {
  constructor(plan, { now = Date.now(), extra = null } = {}) {
    this.day = plan.day;
    this.steps = [];
    this.at = 0;
    this.tries = new Map(); // item id -> quiz answers so far
    this.introduced = new Map(); // group index -> item ids
    this.finished = new Set(); // "item|kind" counted once for progress
    this.reviewed = 0;
    this.extraKind = extra;
    if (extra) {
      for (const item of plan.newItems) this.steps.push({ type: 'extra', item });
      this.total = plan.newItems.length;
      return;
    }
    for (const r of plan.reviews) this.steps.push({ type: r.card === 'r' ? 'recall' : 'spell', item: r.item, card: r.card });
    plan.groups.forEach((group, g) => {
      for (const item of group) this.steps.push({ type: 'guess', item, group: g });
      this.steps.push({ type: 'quizzes', group: g });
    });
    this.total = plan.reviews.length + plan.newItems.length;
    this.reviewsTotal = plan.reviews.length;
    this.settle();
  }

  get current() { return this.steps[this.at] ?? null; }
  get done() { return this.finished.size; }

  /** Expands quiz markers when they come up. */
  settle() {
    while (this.current?.type === 'quizzes') {
      const ids = this.introduced.get(this.current.group) ?? [];
      const items = this.groupItems(this.current.group, ids);
      this.steps.splice(this.at, 1, ...items.map(item => ({ type: 'quiz', item })));
    }
  }

  groupItems(group, ids) {
    const found = [];
    for (const s of this.steps) if (s.item && s.group === group && ids.includes(s.item.id) && !found.includes(s.item)) found.push(s.item);
    return ids.map(id => found.find(i => i.id === id)).filter(Boolean);
  }

  advance() { this.at++; this.settle(); }

  /** Called after advance(): the step comes back after RETRY_GAP other steps. */
  retryLater(step) { this.steps.splice(Math.min(this.at + RETRY_GAP, this.steps.length), 0, step); }

  finish(item, kind) { this.finished.add(`${item.id}|${kind}`); }

  record(step, fields) { return { item: step.item.id, card: step.card ?? 'r', ...fields }; }

  // New words

  /** "我認得": a four-choice question first. */
  guessKnown() { const s = this.current; this.steps[this.at] = { type: 'check', item: s.item, group: s.group }; return []; }

  /** "看意思": the intro. */
  guessShow() { const s = this.current; this.steps[this.at] = { type: 'intro', item: s.item, group: s.group }; return []; }

  /** The "我認得" question. Right: Easy, and the word is done. Wrong: not counted, then the intro. */
  checkAnswer(right) {
    const s = this.current;
    if (right) {
      this.finish(s.item, 'new');
      this.advance();
      return [this.record(s, { rating: EASY, kind: 'guess', counted: true })];
    }
    this.steps[this.at] = { type: 'intro', item: s.item, group: s.group };
    return [this.record(s, { rating: AGAIN, kind: 'guess', counted: false })];
  }

  introDone() {
    const s = this.current;
    const ids = this.introduced.get(s.group) ?? [];
    if (!ids.includes(s.item.id)) ids.push(s.item.id);
    this.introduced.set(s.group, ids);
    this.advance();
    return [];
  }

  /** The listening quiz: the first answer is counted (right: Good, wrong: Again); a miss comes back until right. */
  quizAnswer(right) {
    const s = this.current;
    const n = this.tries.get(s.item.id) ?? 0;
    this.tries.set(s.item.id, n + 1);
    const rec = this.record(s, { rating: right ? GOOD : AGAIN, kind: 'quiz', counted: n === 0 });
    this.advance();
    if (right) this.finish(s.item, 'new');
    else this.retryLater({ type: 'quiz', item: s.item, retry: true });
    return [rec];
  }

  // Scheduled cards

  /** Reading or spelling card. Only the first answer counts; "忘了" brings the card back once, not counted. */
  cardAnswer(rating, extra = {}) {
    const s = this.current;
    const kind = s.type === 'spell' ? 'spell' : 'recall';
    const rec = this.record(s, { rating, kind, counted: !s.retry, ...extra });
    this.advance();
    if (!s.retry) { this.finish(s.item, s.card); this.reviewed++; }
    if (rating === AGAIN && !s.retry) this.retryLater({ ...s, retry: true });
    return [rec];
  }

  // Extra practice

  extraAnswer(right) {
    const s = this.current;
    const rec = this.record(s, { rating: right ? GOOD : AGAIN, kind: 'extra', counted: false });
    this.advance();
    if (right) this.finish(s.item, 'extra');
    else this.retryLater({ ...s, retry: true });
    return [rec];
  }
}
