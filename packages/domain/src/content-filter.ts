/**
 * Language refused in text other runners read: usernames, display names and
 * club names (App Review guideline 1.2 asks for filtering, as well as reports
 * and blocking). Pure, so the app can say so while typing and the API enforces
 * it.
 *
 * Short on purpose. This stops the obvious, including the usual disguises
 * (digits for letters, stretched or spaced-out letters); everything else is
 * what Report and Block are for.
 */

/** Refused wherever they appear inside a word. */
const ANYWHERE = [
  'fuck',
  'nigger',
  'nigga',
  'faggot',
  'chutiya',
  'madarchod',
  'bhenchod',
  'behenchod',
  'bhosdike'
] as const;

/**
 * Refused only as a whole word, because each sits inside ordinary words and
 * names (grape, Ashita, Scunthorpe, Brandi, Lunden).
 */
const WHOLE_WORDS: ReadonlySet<string> = new Set([
  'shit',
  'bitch',
  'cunt',
  'rape',
  'rapist',
  'whore',
  'slut',
  'asshole',
  'bastard',
  'pussy',
  'porn',
  'nazi',
  'hitler',
  'kike',
  'chink',
  'randi',
  'gaand',
  'lund',
  'bhosdi'
]);

const LOOK_ALIKES: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's'
};

/** Lowercase letters only, with accents and invisible characters removed. */
const words = (text: string): string[] => {
  const folded = text
    .normalize('NFKD')
    .replace(/[\p{Mn}\p{Cf}]/gu, '')
    .toLowerCase()
    .replace(/[013457@$]/g, (character) => LOOK_ALIKES[character] ?? character);
  const tokens = folded.split(/[^a-z]+/).filter(Boolean);
  // "f u c k" and "s.h.i.t": a run of single letters is read as one word.
  const joined: string[] = [];
  let letters = '';
  for (const token of [...tokens, '']) {
    if (token.length === 1) {
      letters += token;
      continue;
    }
    if (letters) joined.push(letters);
    letters = '';
    if (token) joined.push(token);
  }
  return joined;
};

const isRefusedWord = (word: string): boolean =>
  WHOLE_WORDS.has(word) || ANYWHERE.some((fragment) => word.includes(fragment));

export const containsObjectionableText = (text: string): boolean =>
  words(text).some(
    // Also read with stretched letters closed up: "shiiit".
    (word) => isRefusedWord(word) || isRefusedWord(word.replace(/(.)\1{2,}/g, '$1'))
  );

/** What a runner is told when a name is refused. */
export const OBJECTIONABLE_NAME_MESSAGE = "That name isn't allowed. Try another.";
