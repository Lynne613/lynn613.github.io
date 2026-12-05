// Reading aloud with the browser's own speechSynthesis only. No speech service is called by this page.
// iOS speaks only inside a tap, so speak() is called synchronously from click and key handlers; there is no timer.

export const normLang = lang => String(lang || '').replace(/_/g, '-').toLowerCase().replace(/^vie(?=-|$)/, 'vi');
export const isVietnamese = v => /^vi(-|$)/.test(normLang(v.lang));
export const isOnline = v => v.localService === false || /online/i.test(v.name || '');

function rank(v) {
  let score = 0;
  if (normLang(v.lang) === 'vi-vn') score += 4;
  if (/super-compact/.test(v.voiceURI || '')) score -= 1; // Apple lists a lower-quality Linh too
  if (/espeak/i.test(`${v.name} ${v.voiceURI}`)) score -= 2;
  if (v.default) score += 0.5;
  return score;
}

/**
 * The voice to use. saved: {uri, name, lang} the learner picked, if any.
 * Returns {voice, ask, online}: voice null means "set only lang", ask means only online voices exist and the learner
 * must agree first (their text goes to the voice's provider).
 */
export function chooseVoice(voices, saved, allowOnline = false) {
  const vi = voices.filter(isVietnamese);
  if (saved) {
    const mine = vi.find(v => v.voiceURI === saved.uri) ?? vi.find(v => v.name === saved.name && normLang(v.lang) === normLang(saved.lang));
    if (mine) return { voice: mine, ask: false, online: isOnline(mine) };
  }
  const local = vi.filter(v => !isOnline(v)).sort((a, b) => rank(b) - rank(a));
  if (local.length) return { voice: local[0], ask: false, online: false };
  const online = vi.filter(isOnline).sort((a, b) => rank(b) - rank(a));
  if (online.length) return allowOnline ? { voice: online[0], ask: false, online: true } : { voice: null, ask: true, online: true };
  return { voice: null, ask: false, online: false };
}

/** Which install help to show. */
export function platform(ua = navigator.userAgent, touch = navigator.maxTouchPoints ?? 0) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Windows/.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Linux|X11|CrOS/.test(ua)) return 'linux';
  return 'other';
}

export const INSTALL_HELP = {
  ios: ['打開「設定」>「輔助使用」>「朗讀內容」>「聲音」。', '選「越南文」，下載 Linh。', '完全關掉 Safari 再打開這一頁。'],
  mac: ['打開「系統設定」>「輔助使用」>「朗讀內容」。', '在「系統聲音」選「管理聲音」，勾選越南文的 Linh。', '完全結束瀏覽器再打開。'],
  android: ['打開「設定」，搜尋「文字轉語音」。', '在偏好的引擎（例如 Google）裡選「安裝語音資料」，下載越南文。', '完全關掉瀏覽器再打開。各廠牌的選單名稱可能不同。'],
  windows: ['打開「設定」>「時間與語言」>「語音」>「新增語音」，安裝越南文（An）。', '建議用 Edge：Chrome 和 Firefox 可能讀不到新裝的語音（還沒實際確認）。', '完全關掉瀏覽器再打開。'],
  linux: ['安裝 espeak-ng 和 speech-dispatcher（例如 sudo apt install espeak-ng speech-dispatcher-espeak-ng）。', '完全關掉瀏覽器再打開。espeak 的聲音比較機械，但聲調可以聽。'],
  other: ['在系統設定裡找「文字轉語音」或「朗讀」，安裝越南文語音。', '完全關掉瀏覽器再打開。'],
};

export class Speaker {
  constructor(synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance) {
    this.synth = synth;
    this.Utterance = Utterance;
    this.voice = null;
    this.rate = 0.9;
    this.token = 0;
    this.onstate = null; // (speaking: boolean) => void
  }

  get available() { return !!(this.synth && this.Utterance); }

  voices() { return this.available ? this.synth.getVoices() : []; }

  /** Speaks now. Must be called inside a click or key handler on iOS. Older sentences are dropped. */
  speak(text) {
    if (!this.available || !text) return false;
    const token = ++this.token;
    this.synth.cancel();
    const u = new this.Utterance(text);
    u.lang = 'vi-VN';
    if (this.voice) u.voice = this.voice;
    u.rate = this.rate;
    u.onstart = () => { if (token === this.token) this.onstate?.(true); };
    u.onend = u.onerror = () => { if (token === this.token) this.onstate?.(false); };
    this.synth.speak(u);
    return true;
  }

  stop() { this.token++; if (this.available) this.synth.cancel(); this.onstate?.(false); }
}
