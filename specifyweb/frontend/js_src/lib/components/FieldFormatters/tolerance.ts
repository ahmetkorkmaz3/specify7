/** Compile a tolerance rule independently to preserve its groups and backreferences. */
export function compileTolerancePattern(
  pattern: string | undefined
): RegExp | undefined {
  if (pattern === undefined || pattern.trim() === '') return undefined;
  try {
    return new RegExp(`^(?:${pattern})(?![\\s\\S])`, 'u');
  } catch {
    return undefined;
  }
}
