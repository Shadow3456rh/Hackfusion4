// Common profanity patterns in English, Hindi, Marathi, Hinglish, and Romanised forms
// Used for masking in the UI — NOT for filtering or censoring reports

const profanityPatterns = [
  // English
  /\b(fuck|shit|damn|ass|bitch|bastard|crap|dick|hell)\w*/gi,
  // Hindi / Hinglish romanised
  /\b(saala|saale|saali|chutiya|madarchod|behenchod|bc|mc|gaand|gaandu|harami|haramkhor|kamina|kamine|kamini|gadha|ullu|bakchod|bakchodi|bhosdike|bsdk|lodu|laude|randi|ch+ut)\w*/gi,
  // Marathi romanised
  /\b(zhavnya|zhavla|bokya|aai\s*zhavadya|jhava|gadha|chinal)\w*/gi,
];

/**
 * Mask profanity in text for display (e.g., "s***")
 */
export function maskProfanity(text: string): string {
  let masked = text;
  for (const pattern of profanityPatterns) {
    masked = masked.replace(pattern, (match) => {
      if (match.length <= 2) return match;
      return match[0] + "*".repeat(match.length - 1);
    });
  }
  return masked;
}

/**
 * Check if text contains profanity
 */
export function containsProfanity(text: string): boolean {
  return profanityPatterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
}
