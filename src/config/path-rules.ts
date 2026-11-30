export interface PathRule { pattern: string; instructions: string }

/** Deliberately supports the same small pattern language as Honeycomb glob. */
export function parsePathRules(value: unknown): PathRule[] | undefined {
  if (!Array.isArray(value) || value.length > 16) return;
  const result: PathRule[] = [];
  let size = 0;
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).length !== 2) return;
    const { pattern, instructions } = entry as Record<string, unknown>;
    if (typeof pattern !== 'string' || pattern.length > 256 || /[\\:[\]{}()!\p{Cc}]/u.test(pattern) ||
        !pattern.split('/').every(part => part && part !== '..' && part !== '.' && (!part.includes('**') || part === '**')) ||
        typeof instructions !== 'string' || !instructions.trim() || instructions.length > 2000) return;
    size += pattern.length + instructions.length;
    if (size > 8000) return;
    result.push({ pattern, instructions });
  }
  return result;
}
