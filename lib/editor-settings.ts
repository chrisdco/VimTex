const RELATIVE_LINE_NUMBERS_KEY = "vimtex:relativeLineNumbers";

export function loadRelativeLineNumbers(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const stored = localStorage.getItem(RELATIVE_LINE_NUMBERS_KEY);
    if (stored === null) return true;
    return stored === "1";
  } catch {
    return true;
  }
}

export function saveRelativeLineNumbers(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    // Store "off" too: a missing value loads as the default, which is on.
    localStorage.setItem(RELATIVE_LINE_NUMBERS_KEY, enabled ? "1" : "0");
  } catch {
    // Quota or private browsing — ignore.
  }
}
