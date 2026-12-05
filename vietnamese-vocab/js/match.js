// Judging a typed spelling answer (docs/cards/P036-vocab-web.md, "打字判分"), and the mark keys under the input.
import { fold, overlaps } from './text.js';

const TONE_MARKS = { '̀': 'huyen', '́': 'sac', '̉': 'hoi', '̃': 'nga', '̣': 'nang' };
const TONE_CHAR = { ngang: '', huyen: '̀', sac: '́', hoi: '̉', nga: '̃', nang: '̣' };
export const TONE_NAMES = { ngang: 'ngang', huyen: 'huyền', sac: 'sắc', hoi: 'hỏi', nga: 'ngã', nang: 'nặng' };
export const TONE_SAMPLE = { ngang: 'a', huyen: 'à', sac: 'á', hoi: 'ả', nga: 'ã', nang: 'ạ' };
const ZERO_WIDTH = /[​-‍⁠﻿]/g;
const MARKED = /[̀-ͯđ]/; // any combining mark or đ, after NFD
const INITIAL = /^(ngh|ng|gh|gi|kh|nh|ph|th|tr|ch|qu|b|c|d|đ|g|h|k|l|m|n|p|q|r|s|t|v|x)/;

/** Trim, drop zero-width characters, NFC, lowercase, hyphens to spaces, no punctuation at either end, one space between words. */
export function clean(text) {
  return String(text).replace(ZERO_WIDTH, '').normalize('NFC').toLowerCase().replace(/[-‐‑–]/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/\s+/g, ' ');
}

/** One syllable as letters (with ă â ê ô ơ ư đ) and a tone. More than one tone mark makes it invalid. */
export function syllable(text) {
  const tones = [];
  const rest = [...text.normalize('NFD')].filter(ch => {
    if (TONE_MARKS[ch]) { tones.push(TONE_MARKS[ch]); return false; }
    return true;
  }).join('').normalize('NFC');
  let letters = rest;
  const m = letters.match(INITIAL);
  if (m && m[0] !== 'qu' && m[0] !== 'gi' && letters === m[0] + 'y') letters = m[0] + 'i'; // kỹ = kĩ, sỹ = sĩ, hy = hi
  return { letters, tone: tones[0] ?? 'ngang', invalid: tones.length > 1 || !/^[\p{L}]+$/u.test(rest) };
}

export const parse = text => clean(text).split(' ').filter(Boolean).map(syllable);
const key = sylls => sylls.map(s => `${s.letters}${s.tone}`).join(' ');
const hanoi = letters => letters.replace(/^(gi(?=[aeiouyăâêôơư])|d|r)/, 'z').replace(/^x/, 's').replace(/^tr/, 'ch');

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

/**
 * The verdict for `input` against `item`:
 *   right, other (a different word from the list with an overlapping meaning), tone, nomarks (not graded),
 *   marks (vowel marks or đ), near (a Hanoi homophone or one letter off), wrong, invalid (not graded), empty.
 * `list` gives the other words; `southern` is set when the answer was the word's Southern form.
 */
export function judge(input, item, list) {
  const typed = parse(input);
  if (!typed.length) return { verdict: 'empty' };
  if (typed.some(s => s.invalid)) return { verdict: 'invalid' };
  const target = parse(item.word);
  const typedKey = key(typed);
  if (typedKey === key(target)) return { verdict: 'right' };
  if (item.region === 'north' && item.counterpart && typedKey === key(parse(item.counterpart))) return { verdict: 'right', southern: item.counterpart };
  const other = list?.items.find(o => o.id !== item.id && o.word !== item.word && key(parse(o.word)) === typedKey);
  if (other && overlaps(other.parts, item.parts)) return { verdict: 'other', word: other };
  const hasMarks = MARKED.test(clean(input).normalize('NFD'));
  const same = typed.length === target.length;
  if (same && typed.every((s, i) => s.letters === target[i].letters)) {
    if (!hasMarks) return { verdict: 'nomarks' };
    return { verdict: 'tone', syllables: typed.map((s, i) => ({ typed: s.tone, want: target[i].tone })).filter(t => t.typed !== t.want) };
  }
  if (fold(input) === fold(item.word)) return hasMarks ? { verdict: 'marks' } : { verdict: 'nomarks' };
  if (same && typed.every((s, i) => hanoi(s.letters) === hanoi(target[i].letters) && s.tone === target[i].tone)) return { verdict: 'near', why: 'hanoi' };
  const letters = item.word.replace(/\s/g, '');
  if (!other && [...letters].length >= 4 && editDistance([...clean(input)], [...clean(item.word)]) === 1) return { verdict: 'near', why: 'letter' };
  return { verdict: 'wrong' };
}

/** "你打 sắc（á），應該是 huyền（à）" for each syllable whose tone is wrong. */
export const toneHint = t => `你打 ${TONE_NAMES[t.typed]}（${TONE_SAMPLE[t.typed]}），應該是 ${TONE_NAMES[t.want]}（${TONE_SAMPLE[t.want]}）`;

// MARK: the two rows of mark keys

const VOWELS = 'aăâeêioôơuưy';
const MODIFIED = 'ăâêôơư';

/** Where the tone mark goes in a syllable written without one (index into its characters), or -1. */
export function toneSpot(letters) {
  const chars = [...letters];
  let start = 0;
  const lower = letters;
  if (/^qu/.test(lower)) start = 2;
  else if (/^gi[aăâeêoôơuưy]/.test(lower)) start = 2;
  const spots = [];
  for (let i = start; i < chars.length; i++) if (VOWELS.includes(chars[i])) spots.push(i);
  if (!spots.length) return /^gi/.test(lower) ? 1 : -1; // gì
  const cluster = [];
  for (const i of spots) if (!cluster.length || i === cluster[cluster.length - 1] + 1) cluster.push(i);
  const modified = cluster.filter(i => MODIFIED.includes(chars[i]));
  if (modified.length) return modified[modified.length - 1];
  if (cluster.length === 1) return cluster[0];
  const end = cluster[cluster.length - 1];
  if (end < chars.length - 1) return end; // a final consonant follows
  const pair = cluster.map(i => chars[i]).join('');
  if (['oa', 'oe', 'uy'].includes(pair)) return cluster[1];
  return cluster.length === 3 ? cluster[1] : cluster[0];
}

/** The word around the caret: [start, end) of the letters before and after it. */
function around(value, caret) {
  let start = caret, end = caret;
  while (start > 0 && /\p{L}|\p{M}/u.test(value[start - 1])) start--;
  while (end < value.length && /\p{L}|\p{M}/u.test(value[end])) end++;
  return [start, end];
}

/**
 * Applies a mark key to the syllable at the caret. key: a tone id (huyen, sac, hoi, nga, nang), 'đ', or one of ă â ê ô ơ ư.
 * Returns the new value and caret.
 */
export function applyKey(value, caret, keyName) {
  const [start, end] = around(value, caret);
  const word = value.slice(start, end);
  let next;
  if (TONE_CHAR[keyName] !== undefined) {
    if (!word) return { value, caret };
    const { letters, tone } = syllable(word);
    const spot = toneSpot(letters);
    if (spot < 0) return { value, caret };
    const chars = [...letters];
    const mark = tone === keyName ? '' : TONE_CHAR[keyName]; // pressing the same tone again removes it
    chars[spot] = (chars[spot] + mark).normalize('NFC');
    next = chars.join('');
  } else {
    const base = { 'ă': 'a', 'â': 'a', 'ê': 'e', 'ô': 'o', 'ơ': 'o', 'ư': 'u', 'đ': 'd' }[keyName];
    const { letters, tone } = syllable(word || '');
    const chars = [...letters];
    let i = -1;
    if (keyName === 'đ') i = chars[0] === 'd' ? 0 : -1;
    else for (let j = chars.length - 1; j >= 0; j--) if (fold(chars[j]) === base && chars[j] !== keyName) { i = j; break; }
    if (i < 0) {
      const v = value.slice(0, caret) + keyName + value.slice(caret);
      return { value: v, caret: caret + keyName.length };
    }
    chars[i] = keyName;
    next = chars.join('');
    if (tone !== 'ngang') {
      const spot = toneSpot(next);
      const c = [...next];
      c[spot] = (c[spot] + TONE_CHAR[tone]).normalize('NFC');
      next = c.join('');
    }
  }
  const v = value.slice(0, start) + next + value.slice(end);
  return { value: v, caret: start + next.length };
}
