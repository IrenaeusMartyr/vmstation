// COMSIG_MOVABLE_HEAR handlers that mark up the words a listener hears, spoken or over the radio (a traitor's
// highlighted codewords).
import type { Mob } from "../engine/mob";

type HeardSpeechMarker = (listener: Mob, escapedMessage: string) => string;
const heardSpeechMarkers: HeardSpeechMarker[] = [];

export function addHeardSpeechMarker(marker: HeardSpeechMarker): void {
  heardSpeechMarkers.push(marker);
}

/** The already escaped words of a message, marked up for this listener */
export function markHeardSpeech(listener: Mob, escapedMessage: string): string {
  return heardSpeechMarkers.reduce((text, marker) => marker(listener, text), escapedMessage);
}
