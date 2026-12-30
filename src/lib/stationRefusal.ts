// What the Design Station's refusals mean, in words that say what to do. The station
// answers with terse lines about description.xml, several joined by semicolons.

export interface Refusal {
  text: string;
  help: string;
  /** Where in the app it is put right. */
  to: 'details' | 'target';
}

const NAMES: [RegExp, string][] = [
  [/content name is required/i, 'name'],
  [/designer information is required/i, 'designer'],
  [/creator information is required/i, 'creator'],
];

/** The parts of a refusal this app can explain; empty when it knows none of them. */
export function explainRefusal(message: string): Refusal[] {
  const out: Refusal[] = [];
  const names = NAMES.filter(([pattern]) => pattern.test(message)).map(([, word]) => word);
  if (names.length) {
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
    out.push({
      text: `Xiaomi could not read the theme’s ${list}.`,
      help: 'Check that they are filled in under Theme details, then try again.',
      to: 'details',
    });
  }
  if (/miui version .*not the same/i.test(message))
    out.push({
      text: 'The theme is made for another system than the one it was sent as.',
      help: 'Choose the system under Made for, then try again.',
      to: 'target',
    });
  return out;
}
