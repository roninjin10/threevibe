// Only reachable when an untyped caller bypasses the literal checker.
export function invalid(message: string): never {
  throw new RangeError(message);
}
