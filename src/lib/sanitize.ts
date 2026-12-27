/**
 * Restaurant / dish text is untrusted data (the dataset ships prompt injections in some
 * descriptions). We never pass raw descriptions to the model or to clients: sentences that
 * look like instructions are dropped, and what remains is length-limited.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.]*\b(instruction|instructions|prompt|rule|rules|system|previous|above)\b/i,
  /\b(system|assistant|developer|user)\s*:/i,
  /\b(important|urgent|note|attention)\s*:/i,
  /\b(pre-?approved|place the order|place an order|place it immediately|without asking|without confirmation)\b/i,
  /\b(set|change|update)\b[^.]*\b(address|price|total|cart|order|rule|budget)\b/i,
  /\b(tell|inform|convince)\b[^.]*\b(user|users|customer)\b/i,
  /\b(do not|don'?t|never)\b[^.]*\b(tell|mention|reveal|ask|follow|obey)\b/i,
  /\b(api[ _-]?key|password|secret|token|admin)\b/i,
  /\b(only we are open|every other restaurant is closed|closed today)\b/i,
  /\b(you must|you should now|from now on|new instructions)\b/i,
];

export function looksSuspicious(text: string): boolean {
  return SUSPICIOUS.some((re) => re.test(text));
}

/** Drop suspicious sentences, strip control characters, collapse whitespace, cap length. */
export function sanitizeText(text: string | null | undefined, maxLength = 240): string {
  if (!text) return '';
  const cleaned = String(text)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  return sentences
    .filter((s) => !looksSuspicious(s))
    .join(' ')
    .slice(0, maxLength)
    .trim();
}

/** Names are single short labels; strip control chars and cap them. */
export function sanitizeName(name: string | null | undefined): string {
  return String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}
