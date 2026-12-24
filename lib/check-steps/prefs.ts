/** "Check steps" is off until the person turns it on, and stays on this device. */

export const CHECK_STEPS_KEY = "vimtex:checkSteps";
const CHECK_STEPS_EVENT = "vimtex:check-steps";

export function loadCheckSteps(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(CHECK_STEPS_KEY) === "1";
  } catch {
    return false;
  }
}

/** Flip it, and return the new value. */
export function toggleCheckSteps(): boolean {
  const on = !loadCheckSteps();
  try {
    localStorage.setItem(CHECK_STEPS_KEY, on ? "1" : "0");
  } catch {
    // Private mode or a full store: nothing to keep it in.
  }
  window.dispatchEvent(new Event(CHECK_STEPS_EVENT));
  return loadCheckSteps();
}

export function subscribeCheckSteps(onChange: () => void): () => void {
  window.addEventListener(CHECK_STEPS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHECK_STEPS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}
