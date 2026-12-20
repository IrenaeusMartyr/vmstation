// Dreams (Dreaming.dm): sleepers see things, in pieces a second or three apart, coloured by the bedsheet over them
import { world } from "../engine/world";
import { Stat } from "../engine/mob";
import { Bedsheet } from "./objects/bedsheets";
import { Carbon } from "./mobs/human";
import { namesFile, stringsFile } from "./strings";
import { aAn, pick, prob, rand } from "./util";

const dreaming = new WeakSet<Carbon>();

/** The last pass over a noun from the list: an adjective half of the time, and its article */
function dreamNoun(template: string): string {
  const noun = prob(50) ? template.replace("%ADJECTIVE%", pick(namesFile("adjectives"))) : template.replace("%ADJECTIVE% ", "");
  return noun.includes("%A% ") ? aAn(noun.replace("%A% ", "")) : noun;
}

/** dream(): you see a subject, doing or about to do something, most of the time to an object */
function dream(C: Carbon): void {
  const sheetNouns = [...(C.loc?.contents ?? [])].flatMap((o) => (o instanceof Bedsheet ? o.dreamMessages : []));
  const strings = stringsFile("dreamstrings.txt");
  const fragments = ["you see", dreamNoun(sheetNouns.length && prob(90) ? pick(sheetNouns) : pick(strings))];
  if (prob(50)) fragments.push(`${prob(35) ? `${pick(namesFile("adverbs"))} ` : ""}${pick(namesFile("ing_verbs"))}`);
  else fragments.push(`will ${pick(namesFile("verbs"))}`);
  if (!prob(25)) {
    fragments.push(dreamNoun(pick(strings)));
    dreaming.add(C);
  }
  dreamSequence(C, fragments);
}

/** dream_sequence(): the pieces one by one, until it wakes or falls into critical condition */
function dreamSequence(C: Carbon, fragments: string[]): void {
  if (C.destroyed || C.stat !== Stat.Unconscious || C.inCritical()) return void dreaming.delete(C);
  C.toChat(`<span class='notice'><i>... ${fragments.shift()} ...</i></span>`);
  if (fragments.length) C.addTimer(() => dreamSequence(C, fragments), rand(10, 30) * 100);
  else dreaming.delete(C);
}

/** handle_dreams() */
world.events.on("handleDreams", (C: Carbon) => {
  if (prob(10) && !dreaming.has(C)) dream(C);
});
