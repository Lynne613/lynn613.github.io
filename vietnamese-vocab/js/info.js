// What a word's screens show besides the word: Hán, the example, tones, Hanoi hints, sources.
import { h, icon, vi } from './ui.js';
import { parse, TONE_NAMES } from './match.js';

export const POS_NOTE = '詞性';
export const SHORT_EXAMPLE = 60;

/** The Hán line, only for reviewed characters; a note only when the usage differs from Chinese. */
export function hanView(item, settings) {
  if (!settings.showHan || !item.han) return null;
  return h('div.stack',
    h('div.han', h('span.muted.small', '漢字'), h('b', { lang: 'zh-Hant' }, item.han), item.hanType === 'shifted' ? h('span.small.muted', '用法和中文不同') : null),
    item.hanType === 'shifted' && item.hanNote ? h('p.han-note', item.hanNote) : null);
}

export function speakButton(app, text, label = '念出來') {
  const b = h('button.icon-btn.outline', { type: 'button', 'aria-label': label, title: label, onclick: () => app.say(text, b) }, icon('speaker-high'));
  return b;
}

/** The example sentence; `blank` replaces the word with a gap (spelling cards). */
export function exampleView(app, item, { blank = false, credit = false, speak = true } = {}) {
  const ex = item.example;
  let sentence = ex.vi;
  if (blank) {
    if (!ex.cloze) return null;
    sentence = h('span', { lang: 'vi' }, ex.vi.slice(0, ex.cloze[0]), h('span.blank', h('span.sr-only', '空格')), ex.vi.slice(ex.cloze[1]));
  }
  return h('div.example',
    h('div.vi', blank ? sentence : vi(sentence), speak && !blank ? speakButton(app, ex.vi, '念例句') : null),
    h('p.zh', ex.zh),
    credit ? creditView(app, item) : null);
}

export function creditView(app, item) {
  const ex = item.example;
  if (ex.src === 'tatoeba') {
    return h('p.credit', '例句：Tatoeba ', ex.credit.map(([n, name], i) => [i ? '、' : '',
      h('a', { href: `https://tatoeba.org/zh-tw/sentences/show/${n}`, target: '_blank', rel: 'noopener' }, `#${n}`), `（${name}）`]), '，CC BY 2.0 FR');
  }
  if (ex.src === 'wiktionary') {
    return h('p.credit', '例句：', h('a', { href: app.meta.wiktionary + encodeURIComponent(item.word), target: '_blank', rel: 'noopener' }, '維基詞典'), ' 貢獻者，CC BY-SA 4.0');
  }
  return h('p.credit', '例句：AI 草稿，還沒給母語者看過');
}

/** Each syllable's tone with how it differs from Mandarin and Taiwanese. */
export function toneView(app, item) {
  const tones = new Map(app.meta.tones.map(t => [t.id, t]));
  const syllables = item.word.split(' ');
  const parsed = parse(item.word);
  const rows = parsed.map((s, i) => {
    const t = tones.get(s.tone);
    if (!t) return null;
    return h('div.tone-row', h('span', h('b', { lang: 'vi' }, syllables[i]), `：${t.name}（調值 ${t.chao}${t.chao.includes("ʔ") ? "，ʔ 是喉嚨突然收緊" : ""}）`),
      h('span.small.muted', t.mandarin), t.traps?.[0] ? h('span.small.muted', `常見錯誤：${t.traps[0]}`) : null);
  });
  const hint = parsed.some(s => s.tone === 'huyen') && parsed.some(s => s.tone === 'hoi')
    ? h('p.small.muted', 'huyền（à）和 hỏi（ả）是華語母語者最容易混的一組：à 不是國語四聲。') : null;
  return h('div.stack', rows, hint);
}

/** Where Hanoi pronunciation and the spelling disagree. */
export function hanoiHints(word) {
  const hints = new Set();
  for (const s of word.toLowerCase().split(' ')) {
    if (/^(gi|d|r)/.test(s)) hints.add('d、gi、r 開頭在河內都念 [z]。');
    if (/^[sx]/.test(s)) hints.add('s 和 x 在河內念起來一樣。');
    if (/^(ch|tr)/.test(s)) hints.add('ch 和 tr 在河內念起來一樣。');
  }
  return [...hints];
}

/** The "更多" part of the intro and the answer side. */
export function moreView(app, item, { example = false } = {}) {
  const hints = hanoiHints(item.word);
  const parts = [
    example ? exampleView(app, item) : null,
    h('div.stack', h('h3', '聲調'), toneView(app, item)),
    hints.length ? h('div.stack', h('h3', '北音提示'), hints.map(x => h('p.small', x))) : null,
    item.region !== 'both' || item.counterpart ? h('div.stack', h('h3', '南北用法'), h('p.small', regionText(item))) : null,
    creditView(app, item),
    item.draft?.meaning ? h('p.small.muted', '中文意思是 AI 草稿，還沒給母語者看過。') : null,
  ];
  return h('details.more', h('summary', '更多', icon('caret-down')), h('div.stack', parts));
}

export function regionText(item) {
  const other = item.counterpart ? vi(item.counterpart) : null;
  if (item.region === 'north') return ['北部用語', other ? ['；南部常說 ', other, '。'] : '。'];
  if (item.region === 'south') return ['南部用語', other ? ['；北部（河內）說 ', other, '。'] : '。'];
  return other ? ['另一種說法：', other, '。'] : '南北都用。';
}

export function metaLine(item) {
  return h('p.meta-line', h('span', item.pos), h('span', '·'), h('span', `${item.level}（估計）`), h('span', '·'), h('span', item.topic));
}

export const syllableCount = word => word.trim().split(/\s+/).length;
export { TONE_NAMES };
