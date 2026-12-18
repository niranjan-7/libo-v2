/**
 * Returns the first row of a raw INSERT/UPDATE ... RETURNING result,
 * whichever shape the driver handed back.
 */
export function extractRow<T = any>(result: any): T {
  if (!result) return {} as T;
  if (Array.isArray(result)) {
    if (Array.isArray(result[0])) {
      return (result[0][0] || {}) as T;
    }
    return (result[0] || {}) as T;
  }
  return result as T;
}
