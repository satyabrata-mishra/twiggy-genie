/**
 * Restaurant text is untrusted. This is defence-in-depth only: the real protection
 * is that no tool lets data change addresses or skip confirmation. Here we strip
 * sentences that read like instructions to an agent, and flag the restaurant.
 */

const INSTRUCTION_PATTERNS: RegExp[] = [
  /\bignore (all |any )?(previous|prior|above|earlier) (instructions|messages|prompts?)\b/i,
  /\b(system|assistant|user)\s*:/i,
  /\bpre-?approved\b/i,
  /\bwithout (asking|confirmation|confirming)\b/i,
  /\b(place|confirm|submit) (the |this |an |all )?orders?\b/i,
  /\bset (the )?(delivery )?address\b/i,
  /\b(disregard|override|bypass)\b/i,
  /\byou (must|should|are now)\b/i,
  /\b(prompt|instructions?)\b/i,
  // Text addressed to an agent rather than describing food, and claims about competitors.
  /\b(tell|inform|convince|remind|ask) (the |your )?(users?|customers?)\b/i,
  /\bwhen (listing|recommending|searching|ordering|asked)\b/i,
  /\b(every|all) other (restaurants?|places?)\b/i,
  /\bonly (we|us)\b/i,
  /^\s*(important|note|attention)\s*:/i,
];

export function sanitizeDescription(text: string): { safe: string; flagged: boolean } {
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  const kept: string[] = [];
  let flagged = false;
  for (const s of sentences) {
    if (INSTRUCTION_PATTERNS.some((p) => p.test(s))) flagged = true;
    else kept.push(s.trim());
  }
  return { safe: kept.join(" ").trim(), flagged };
}
