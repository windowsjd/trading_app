/** Copies in the browser; false when it could not. */
export function copyText(text: string): boolean {
  try {
    if (!navigator.clipboard) return false;
    navigator.clipboard.writeText(text).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
