/** The icon sheets languages take their 16x16 icons from */
export const LANGUAGE_SHEETS = ["icons/misc/language", "icons/vm/language", "icons/vm/dwarf/misc/language", "icons/vm/space/tongues"] as const;

/** The CSS class of a language's icon, as chat and the Language Menu show it */
export function languageIconClass(sheet: string, state: string): string {
  return `licon-${Math.max(0, (LANGUAGE_SHEETS as readonly string[]).indexOf(sheet))}-${state}`;
}
