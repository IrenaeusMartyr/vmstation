// /datum/language_holder (modules/language/language_holder.dm): the languages something knows, the shadow languages
// its body lets it understand without knowing them, the one language it's limited to speaking, the default picked in
// the Language Menu, and omnitongue. Every movable makes one from its initial_language_holder the first time it's
// asked; a living mob with a mind is asked through the mind's own copy, which shadows the body's (mobs/living.ts).
import { Movable } from "./movable";

/** has_language() results */
export enum LanguageKnowledge {
  /** LANGUAGE_KNOWN */
  Known = 1,
  /** LANGUAGE_SHADOWED: understood through the body's shadow languages */
  Shadowed = 2,
}

/** A /datum/language_holder subtype, as the typetree defines it */
export interface LanguageHolderDef {
  languages: readonly string[];
  shadow: readonly string[];
  onlySpeaks: string | null;
  /** /datum/language_holder/universal: every language, and omnitongue */
  universal: boolean;
}

/** The owner of a holder: an atom, or a mind (anything with a current body) */
export type LanguageHolderOwner = Movable | { current: Movable | null };

export class LanguageHolder {
  languages = new Set<string>();
  shadowLanguages = new Set<string>();
  /** If set, the only language this can speak (slimes, drones, clockwork mobs) */
  onlySpeaksLanguage: string | null = null;
  selectedDefaultLanguage: string | null = null;
  /** Speaks every language it knows, whatever its tongue says */
  omnitongue = false;
  owner: LanguageHolderOwner | null;

  constructor(owner: LanguageHolderOwner | null, def?: LanguageHolderDef | null) {
    this.owner = owner;
    if (!def) return;
    this.languages = new Set(def.languages);
    this.shadowLanguages = new Set(def.shadow);
    this.onlySpeaksLanguage = def.onlySpeaks;
    if (def.universal) this.grantAllLanguages(true);
  }

  /** copy(): shadow languages are not copied, and the language menu is tied to the holder */
  copy(newOwner: LanguageHolderOwner | null): LanguageHolder {
    const copy = new LanguageHolder(newOwner);
    copy.languages = new Set(this.languages);
    copy.onlySpeaksLanguage = this.onlySpeaksLanguage;
    copy.selectedDefaultLanguage = this.selectedDefaultLanguage;
    copy.omnitongue = this.omnitongue;
    return copy;
  }

  grantLanguage(id: string, shadow = false) {
    (shadow ? this.shadowLanguages : this.languages).add(id);
  }

  grantAllLanguages(omnitongue = false) {
    for (const id of Movable.languageInfo?.all() ?? []) this.grantLanguage(id);
    if (omnitongue) this.omnitongue = true;
  }

  /** get_random_understood_language(): safepick, so nothing when it knows nothing */
  randomUnderstoodLanguage(): string | null {
    const possible = [...this.languages];
    return possible.length ? possible[Math.floor(Math.random() * possible.length)] : null;
  }

  removeLanguage(id: string, shadow = false) {
    (shadow ? this.shadowLanguages : this.languages).delete(id);
  }

  /** remove_all_languages(): shadow languages stay */
  removeAllLanguages() {
    this.languages.clear();
  }

  /** has_language(): known here, or shadowed by the body's holder when this one isn't the body's */
  hasLanguage(id: string): LanguageKnowledge | false {
    if (this.languages.has(id)) return LanguageKnowledge.Known;
    const AM = this.getAtom();
    if (!AM) return false;
    const L = AM.getLanguageHolder(false);
    if (L !== this && L.shadowLanguages.has(id)) return LanguageKnowledge.Shadowed;
    return false;
  }

  /** copy_known_languages_from(): from a holder, an atom or a mind, forgetting our own first if replacing */
  copyKnownLanguagesFrom(thing: LanguageHolder | Movable | { getLanguageHolder(): LanguageHolder }, replace = false) {
    const other = thing instanceof LanguageHolder ? thing : thing.getLanguageHolder();
    if (replace) this.removeAllLanguages();
    for (const l of other.languages) this.grantLanguage(l);
  }

  /** get_atom(): the owner, or the mind's body */
  getAtom(): Movable | null {
    const owner = this.owner;
    if (owner instanceof Movable) return owner;
    return owner?.current ?? null;
  }
}
