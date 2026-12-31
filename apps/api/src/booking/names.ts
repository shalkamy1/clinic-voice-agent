/** Compares a name a caller gave with a saved one (architecture, section 8). */

export function nameWords(name: string): string[] {
  return name
    .replace(/\u0640|[\u064B-\u065F]|\u0670/g, '') // tatweel and diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
}

/** The first words are equal, and every given word is in the saved name in the same order. */
export function nameMatches(given: string, saved: string): boolean {
  const wanted = nameWords(given);
  const known = nameWords(saved);
  if (wanted.length === 0 || wanted[0] !== known[0]) return false;
  let from = 0;
  for (const word of wanted) {
    const found = known.indexOf(word, from);
    if (found === -1) return false;
    from = found + 1;
  }
  return true;
}

/** Every word is equal. */
export function sameName(a: string, b: string): boolean {
  return nameWords(a).join(' ') === nameWords(b).join(' ');
}

export function sameFirstName(a: string, b: string): boolean {
  return nameWords(a)[0] === nameWords(b)[0];
}
