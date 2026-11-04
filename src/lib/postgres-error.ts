/** Prefer an outer transport error: a nested SQL error cannot prove rollback
 * when the connection also reported an unknown transaction outcome. */
export function postgresErrorCode(error: unknown): string | null {
  const seen = new Set<object>();
  while (error && typeof error === "object" && !seen.has(error)) {
    seen.add(error);
    if ("code" in error && typeof error.code === "string") return error.code;
    error = "cause" in error ? error.cause : null;
  }
  return null;
}
