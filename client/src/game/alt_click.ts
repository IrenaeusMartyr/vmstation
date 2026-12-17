// Alt-clicks without Alt: some desktops keep Alt and the mouse for moving windows, so a key from the preferences stands
// in for it
let key = "None";
let held = false;

/** The preference: a key by its BYOND name, or "None" */
export function setAltClickKey(name: string) {
  key = name;
  held = false;
}
/** Whether this is that key, which then counts as held or let go */
export function altClickKeyMoved(name: string, down: boolean): boolean {
  if (name !== key) return false;
  held = down;
  return true;
}
export function releaseAltClick() {
  held = false;
}
/** A click made now is an alt-click */
export const isAltClick = (e: MouseEvent) => e.altKey || held;
