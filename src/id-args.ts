/*
 * The ids after a flag of a maintenance script ("--only 413,515"). A typo
 * must not read as "no filter": an id that is not a positive whole number,
 * or a flag with nothing after it, throws. null means the flag is absent.
 */
export function idsFromArgs(argv: readonly string[], flag: string): number[] | null {
  const i = argv.indexOf(flag);
  if (i === -1) return null;
  const raw = argv[i + 1];
  if (raw === undefined || raw.startsWith('--')) throw new Error(`${flag} needs an id`);
  const parts = raw.split(',').map((p) => p.trim());
  const bad = parts.filter((p) => !/^[1-9]\d*$/.test(p));
  if (bad.length > 0) throw new Error(`${flag}: not an id: ${bad.map((p) => `"${p}"`).join(', ')}`);
  return parts.map(Number);
}

/* The wanted ids that the lookup did not find, for a "No such …" error. */
export function missingIds(wanted: readonly number[], found: readonly number[]): number[] {
  const have = new Set(found);
  return wanted.filter((id) => !have.has(id));
}
