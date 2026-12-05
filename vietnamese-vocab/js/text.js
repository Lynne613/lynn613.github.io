// Text helpers shared by the word list, the plan and the search.

/** Lowercase, đ to d, no tone or vowel marks, words separated by one space: "Điện thoại" -> "dien thoai". */
export function fold(text) {
  return String(text).toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** A meaning split into its parts (P033): two words sharing any part are never each other's distractor. */
export const meaningParts = meaning => new Set(String(meaning).split(/[；、，,;]/).map(s => s.trim()).filter(Boolean));

export function overlaps(a, b) {
  for (const part of a) if (b.has(part)) return true;
  return false;
}

/** Adds what the plan and search need to each word, and indexes the list. `items` are in study order. */
export function makeList(items) {
  const byID = new Map(), byLevel = {};
  items.forEach((item, index) => {
    item.index = index;
    item.parts = meaningParts(item.meaning);
    item.key = fold(item.word);
    byID.set(item.id, item);
    (byLevel[item.level] ??= []).push(item);
  });
  return { items, byID, byLevel };
}
