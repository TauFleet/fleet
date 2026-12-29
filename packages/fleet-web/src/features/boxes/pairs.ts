/** The names and values in `lines`, `name=value` on each that is not empty. */
export function pairsIn(lines: string): Record<string, string> {
  const pairs = lines
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .map(line => {
      const at = line.indexOf('=');
      if (at < 1) throw new Error(`${line} is not name=value`);
      return [line.slice(0, at), line.slice(at + 1)] as const;
    });
  return Object.fromEntries(pairs);
}
