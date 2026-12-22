// The neighbours (a departure, docs/2026-12-21-frontier.md): whoever was on a world before anybody's flag was. There is one on
// each, by a marker, with a cloth laid out. They always want something, and it always comes from some other world, so
// it is work for a quartermaster and a hold: bring it, and that crew goes up in their regard. So does clearing out a
// camp, curing what the place gives people, and making a map of it. Those they know, they give directions to. Their
// friends have a crate of what the place is good for, and two of their own to stand by a flag. The first crew they
// count as family, they declare for, and the whole Reach hears it.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { info, log, LogCategory } from "../../log";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Structure } from "../objects/structures";
import { sectorOfLevel, sectors, type Sector } from "../overmap/overmap";
import { DockingPort } from "../shuttle/shuttle";
import { openUI, type UIHost } from "../ui";
import { pick, shuffle } from "../util";
import { ailmentHooks } from "./ailments";
import { campHooks } from "./camps";
import { FOLK, PortFolk } from "./candlewick_people";
import { discoveriesOn } from "./discoveries";
import { CABIN } from "../overmap/planet_vigil_parts";
import { FACTIONS, FACTION_IDS, factionOfMob, postOfTitle, type FactionId } from "./factions";
import { addCredits, addInfluence, tellFaction, tellReach } from "./influence";
import { bearing, markersOn, type SurveyMarker } from "./markers";
import { ways } from "./raids";
import { crewOf, FrontierHand } from "./rivals";
import { trigHooks } from "./trig";

const ICON = "icons/vm/space/neighbours";
const CLOTH = "/obj/structure/trade_cloth";
/** Regard, out of a hundred, at which they know a crew, count it a friend, and take it for family */
export const KNOWN = 20;
export const FRIEND = 50;
export const KIN = 80;
export const RANKS = ["a stranger", "a familiar face", "a friend", "family"] as const;
export const rankOf = (n: number) => (n >= KIN ? 3 : n >= FRIEND ? 2 : n >= KNOWN ? 1 : 0);
/** What each thing done for them is worth: goods brought, a camp cleared, a cure found, a map made */
const WORTH = { goods: 18, camp: 20, cure: 12, map: 8 };
const DECLARES = 20;
/** Deciseconds between one want and the next, between directions, and before they can spare two people again */
const AGAIN = 900;
const ASKED = 1800;
const SPARED = 9000;

type Goods = [type: string, n: number, name: string, credits: number];
const SN = "/obj/item/reagent_containers/food/snacks";
const SHEET = "/obj/item/stack/sheet";
interface Neighbour {
  world: string;
  name: string;
  desc: string;
  /** Which marker they keep near, if it is there */
  by: string;
  /** Or a place of their own, indoors */
  within?: string;
  hello: string[];
  /** To those they know, and to family */
  warm: string[];
  thanks: string[];
  wants: Goods[];
  gift: { name: string; contains: [string, number][] };
  /** Whom they send to stand by a flag */
  sends: string;
  declares: string;
}
export const NEIGHBOURS: Neighbour[] = [
  {
    world: "verdance", name: "Ammon Tillerman", by: "Tillerman's Green", desc: "The Tillerman of Tillerman's Rest. The Rest is on account of his knees.",
    hello: ["You'll be off a ship. You walk like the ground might leave.", "The Company sends a form every spring. I send it back with a turnip.", "Mind the beans. I don't mind you, but mind the beans."],
    warm: ["There you are. Sit down before you fall down.", "I've told the goat about you."], thanks: ["Well now. That's mended a week's worth of swearing.", "Put it by the door. No, the other door. We've a door now!"],
    wants: [[`${SHEET}/metal`, 25, "sheets of metal", 200], ["/obj/item/stack/cable_coil", 30, "lengths of cable", 150], [`${SN}/spice`, 3, "handfuls of Saffran spice", 260], [`${SHEET}/animalhide`, 3, "hides", 260], [`${SHEET}/glass`, 20, "sheets of glass", 180]],
    gift: { name: "a harvest", contains: [[`${SN}/grown/potato`, 6], [`${SN}/grown/cabbage`, 6], [`${SN}/grown/apple`, 6], [`${SHEET}/mineral/wood`, 40]] }, sends: "Tillerman grandchild",
    declares: "The Tillermans have painted your mark on the barn. It is upside down, but it's very big.",
  },
  {
    world: "isenmark", name: "Sigrun of Holdfast", by: "Fishing Ice", desc: "Fur hat, ice in the eyebrows, and a spear she leans on the way other people lean on a bar.",
    hello: ["You are dressed for somewhere else.", "Good ice today. You can hear it think.", "We came down in a ship also. We burned it, the first winter. It was a good winter."],
    warm: ["Come to the fire. Leave the wind outside.", "The dogs have stopped barking at you. That is a compliment."], thanks: ["This is a winter you have carried up the hill.", "Good. Nobody's toes this year."],
    wants: [[`${SHEET}/mineral/plasma`, 12, "sheets of plasma for the fire", 260], [`${SN}/grown`, 8, "fresh vegetables or fruit", 200], [`${SN}/spice`, 3, "handfuls of Saffran spice", 260], [`${SHEET}/mineral/wood`, 40, "planks", 220], [`${SHEET}/metal`, 20, "sheets of metal", 170]],
    gift: { name: "a winter's hunting", contains: [[`${SHEET}/animalhide`, 5], [`${SHEET}/bone`, 10], [`${SN}/meat/slab`, 6]] }, sends: "Holdfast hunter",
    declares: "Holdfast has given you a chair by the fire. There are only nine chairs.",
  },
  {
    world: "merrow", name: "Aunt Cockle", by: "Slackwater", desc: "The last of Slackwater. She lights all forty-one lamps, every night, by herself.",
    hello: ["You're not one of ours. Well, sit. There's plenty of room.", "They went out with the long tide, all of them, to look. I had bread in.", "Don't answer the sea. It isn't talking to you."],
    warm: ["I've put a lamp in the end house. That one's for you.", "Shoes off. You'll have sand in them. Everybody does."], thanks: ["Oh, that's kind. That's really very kind.", "I'll put it with the others' things. They'll want it when they're back."],
    wants: [[`${SHEET}/mineral/wood`, 30, "planks", 180], ["/obj/item/stack/medical", 2, "dressings or ointment", 170], [`${SHEET}/animalhide`, 3, "hides", 260], [`${SHEET}/metal`, 15, "sheets of metal", 140], [`${SN}/meat`, 5, "cuts of meat", 160]],
    gift: { name: "what the tide left", contains: [[`${SHEET}/animalhide/merrow_pearl`, 4], [`${SN}/merrow_oyster`, 8], [`${SN}/merrow_kelp`, 6]] }, sends: "Slackwater boatman",
    declares: "Aunt Cockle has written you down in the parish book. You are number forty-two.",
  },
  {
    world: "gloam", name: "Ysolde Tallow", by: "The Mother Lamp", desc: "Lamp-maker. She went away when the others did, and came back when she found she couldn't sleep in the light.",
    hello: ["Stand where I can see you. No, that's too bright.", "They're only mushrooms till you're lost. Then they're street lamps.", "Nine pulses. Then it waits. I think it's waiting for ten."],
    warm: ["You've got your eyes in. You look like one of us, and I'm sorry about that.", "I made you a small one. Don't put it out."], thanks: ["That will burn till spring, if there's ever a spring.", "Good glass. Hear it? That's a good glass."],
    wants: [[`${SHEET}/glass`, 20, "sheets of glass", 180], [`${SHEET}/mineral/gold`, 5, "sheets of gold", 280], [`${SHEET}/bone`, 6, "lengths of bone", 150], [`${SN}/grown`, 6, "anything that grew in the sun", 180], [`${SHEET}/animalhide/merrow_pearl`, 1, "a pearl", 200]],
    gift: { name: "a night's gathering", contains: [["/obj/item/gloam_culture", 3], [`${SN}/spice`, 2], ["/obj/item/flashlight/lantern", 2]] }, sends: "Gloam lampbearer",
    declares: "There is a new lamp in the village of the lamp-makers, and it is the colour of your flag.",
  },
  {
    world: "vane", name: "Shiftkeeper Halloran", by: "", desc: "He has clocked on for three hundred and twelve people, every morning, for eleven years. In case.",
    hello: ["Name? You're not on the sheet. I'll put you under Visitors.", "Mind the violet. The gold'll catch you. The violet won't.", "They'll have been held up."],
    warm: ["Morning. I clocked you on already.", "You could have three hundred bunks. Pick one with a view."], thanks: ["I'll book that in. Goods Inward. We've not had a Goods Inward since... well.", "That goes in the canteen. I'll lay a place."],
    wants: [[`${SN}/meat`, 6, "cuts of meat", 180], [`${SN}/grown`, 8, "fresh vegetables or fruit", 200], [`${SHEET}/animalhide`, 3, "hides", 260], [`${SHEET}/mineral/wood`, 30, "planks", 180], [`${SHEET}/plasteel`, 8, "sheets of plasteel", 260]],
    gift: { name: "the canteen's petty cash", contains: [[`${SHEET}/mineral/plasma`, 25], [`${SHEET}/mineral/titanium`, 12], ["/obj/item/tank/internals/oxygen", 2]] }, sends: "Highstay shift hand",
    declares: "Highstay's shift sheet has a new crew on it, in ink. He has never used the ink.",
  },
  {
    world: "carrow", name: "Dr Aurelian Pell", by: "Meridian Camp", desc: "Of the Meridian Society. The Society's relay has been calling for a ship for nine years, and he has stopped being surprised that it isn't you.",
    hello: ["Are you the ship? No. No, quite. Do come in. There is no in.", "They stop to listen when one speaks to them. I read them the minutes.", "Three thousand years, and not one broken window. It keeps me awake."],
    warm: ["My dear colleague! I have saved you the good tablet.", "I've cited you. I had to guess the spelling."], thanks: ["Is that... fresh? I may need a moment.", "The Society will want a receipt. I am the Society. Consider it received."],
    wants: [[`${SN}/grown`, 6, "fresh vegetables or fruit", 180], ["/obj/item/gloam_culture", 1, "a jar of Gloam culture", 220], [`${SHEET}/mineral/silver`, 8, "sheets of silver", 230], [`${SN}/meat`, 5, "cuts of meat", 160], [`${SHEET}/glass`, 15, "sheets of glass", 150]],
    gift: { name: "duplicates from the collection", contains: [["/obj/item/paper/carrow_tablet", 4], ["/obj/item/carrow_eye", 2], [`${SHEET}/mineral/silver`, 10]] }, sends: "Meridian porter",
    declares: "The Meridian Society has elected you a Fellow, by a unanimous vote of Dr Pell.",
  },
  {
    world: "vesper", name: "Foreman Ninefold", by: "Site 9 Gate", desc: "A plasmaman in a white helmet. The Company evacuated Site 9. Nobody asked him whether he found it uncomfortable.",
    hello: ["Lovely day. Take a deep breath. Oh. Oh, don't, then.", "They left everything running. Humans do. I've been switching it off, a bit at a time.", "Hard hats past the gate. I don't care what's in the hat."],
    warm: ["You again! I've put your name on a locker.", "I'd shake your hand, but one of us would regret it."], thanks: ["Now that's a proper delivery. Sign here. And here. And I'll sign here.", "That goes straight on the pumps. You're a marvel."],
    wants: [[`${SHEET}/metal`, 25, "sheets of metal", 200], [`${SHEET}/glass`, 20, "sheets of glass", 180], [`${SHEET}/mineral/uranium`, 5, "sheets of uranium", 240], ["/obj/item/stack/cable_coil", 30, "lengths of cable", 150], [`${SHEET}/mineral/gold`, 4, "sheets of gold", 240]],
    gift: { name: "surplus stock", contains: [[`${SHEET}/mineral/plasma`, 40], ["/obj/item/fuel_rod", 2], [`${SHEET}/plasteel`, 10]] }, sends: "Site 9 watchman",
    declares: "Site 9 is open again, under your management. There is a banner. It says UNDER MANAGEMENT.",
  },
  {
    world: "saffra", name: "Mother Quill", by: "Hermit's Water", desc: "She walked out here to be alone, and has never been so interrupted in her life.",
    hello: ["You walk too evenly. It hears that. Limp a little.", "I saw you come. Last week, in a dream. You were taller.", "There is water. There is always exactly enough, and never any more."],
    warm: ["Sit in the shade I saved you.", "It knows your step now. It says you are heavy, but polite."], thanks: ["The desert gives nothing. So it's as well there are fools in ships.", "I dreamt this. I dreamt there was more of it, but no matter."],
    wants: [[`${SN}/merrow_kelp`, 3, "bundles of kelp", 170], [`${SHEET}/animalhide`, 4, "hides", 300], [`${SHEET}/mineral/wood`, 25, "planks", 160], [`${SHEET}/glass`, 15, "sheets of glass", 150], [`${SN}/grown`, 6, "fresh vegetables or fruit", 180]],
    gift: { name: "a season's spice", contains: [[`${SN}/spice`, 8], [`${SHEET}/mineral/sandstone`, 30], ["/obj/item/reagent_containers/glass/bottle/morphine", 1]] }, sends: "Quill disciple",
    declares: "Mother Quill has told the worm about you. It has agreed to go round.",
  },
  {
    world: "vigil", name: "Salvor Tam Orrery", by: "", within: CABIN, desc: "Mate of the salvage barge. The rest of the crew went aboard the Vigil to have a look. That was a while ago.",
    hello: ["Quiet, isn't it. You get so you can hear your own hat.", "Doors on the port side open if you knock. I'd not knock.", "There's something walks a round in there. Same time every watch. I set my clock by it."],
    warm: ["I've kept the kettle on. I've kept it on for nine months, but this time it was for you.", "Tie up alongside. Company's company."], thanks: ["That's the first new thing I've held since autumn.", "You're a sight for sore eyes, and mine are very sore."],
    wants: [[`${SN}/meat`, 5, "cuts of meat", 160], [`${SN}/grown`, 6, "fresh vegetables or fruit", 180], [`${SHEET}/mineral/plasma`, 10, "sheets of plasma", 220], [`${SHEET}/metal`, 20, "sheets of metal", 170], ["/obj/item/stack/medical", 2, "dressings or ointment", 170]],
    gift: { name: "salvor's share", contains: [[`${SHEET}/plasteel`, 15], [`${SHEET}/mineral/titanium`, 15], ["/obj/item/coolant_drum", 2], [`${SHEET}/mineral/diamond`, 2]] }, sends: "salvage hand",
    declares: "Tam Orrery has painted your colours on the barge, over two coats of somebody else's.",
  },
];
const byWorld = new Map(NEIGHBOURS.map((N) => [N.world, N]));

for (const N of NEIGHBOURS) {
  defineType(`${FOLK}/neighbour_${N.world}`, FOLK, { name: N.name, desc: N.desc, icon: ICON, iconState: N.world, iconLiving: N.world, iconDead: N.world, faction: ["neutral"], lightRange: 3, lightPower: 0.7, lightColor: "#ffcf8a", weatherImmunities: ["ash", "snow", "acid", "sand", "rad", "gale", "rain", "spores", "storm", "vigil"] });
  defineType(`${CLOTH}/${N.world}`, CLOTH, { iconState: `cloth_${N.world}` });
}
defineType(CLOTH, "/obj/structure", { name: "trading cloth", desc: "Laid out with care, and a stone on each corner. What you have brought goes on it.", icon: ICON, iconState: "cloth_verdance", anchored: true, density: false, layer: 2.45, resistanceFlags: 0x40 | 0x20 | 0x10 | 0x2 });

interface Standing {
  regard: number;
  want: Goods | null;
  given: number;
  /** world.time of the next want, of the next directions, and of the next two people */
  next: number;
  ask: number;
  spare: number;
  gift: boolean;
}

export class Local extends PortFolk implements UIHost {
  override type = `${FOLK}/neighbour_verdance`;
  uiKind = "ship_neighbour";
  uiSize: [number, number] = [520, 560];
  cloth: Structure | null = null;
  /** Who they have declared for */
  kin: FactionId | null = null;
  private greeted = 0;
  readonly with: Record<FactionId, Standing> = Object.fromEntries(FACTION_IDS.map((f) => [f, { regard: 0, want: null, given: 0, next: 0, ask: 0, spare: 0, gift: false }])) as never;
  get who(): Neighbour {
    return byWorld.get(this.type.split("neighbour_")[1]) ?? NEIGHBOURS[0];
  }
  protected override lines(): string[] {
    return this.who.hello;
  }
  uiTitle() {
    return this.name;
  }
  override attackHand(user: Mob): boolean {
    const f = factionOfMob(user);
    if (user.intent !== Intent.Help || !f) return super.attackHand(user);
    this.faceAtom(user);
    if (world.time >= this.greeted) {
      this.greeted = world.time + 300;
      this.say(pick(this.with[f].regard >= FRIEND ? this.who.warm : this.who.hello));
    }
    return openUI(user, this);
  }
  /** What they want of a crew just now; something else each time */
  want(f: FactionId): Goods | null {
    const S = this.with[f];
    if (!S.want && world.time >= S.next) {
      S.want = pick(this.who.wants);
      S.given = 0;
    }
    return S.want;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    const f = factionOfMob(user);
    if (user.intent !== Intent.Help || !f) return super.attackBy(I, user, params);
    this.faceAtom(user);
    const W = this.want(f);
    if (!W || !I.isType(W[0])) return this.say(W ? `That's kind, but it's ${W[2]} I want.` : "I've all I need for now. Come back in a bit."), true;
    this.receive(f, user, [I]);
    return true;
  }
  /** Takes what is wanted out of a heap of things */
  receive(f: FactionId, user: Mob, things: Atom[]): number {
    const S = this.with[f];
    const W = this.want(f);
    if (!W) return 0;
    let took = 0;
    for (const A of things) {
      const left = W[1] - S.given;
      if (left <= 0) break;
      if (A.destroyed || !A.isType(W[0])) continue;
      if (A instanceof Stack) {
        const n = Math.min(left, A.amount);
        A.use(n);
        S.given += n;
        took += n;
      } else {
        (A as Item).qdel();
        S.given++;
        took++;
      }
    }
    if (!took) return 0;
    if (S.given < W[1]) {
      this.say(`That's ${S.given}. ${W[1] - S.given} more would do it.`);
      return took;
    }
    S.want = null;
    S.next = world.time + AGAIN;
    this.say(pick(this.who.thanks));
    // Whose job it is does it better: they know what to say while it is being counted
    const deft = postOfTitle(user.mind?.assignedRole)?.post === "quartermaster";
    addCredits(f, W[3]);
    addInfluence(f, 4, "contracts", `Brought ${W[1]} ${W[2]} to ${this.name}, of ${this.world_?.name ?? "somewhere"}.`);
    this.warm(f, WORTH.goods * (deft ? 1.4 : 1));
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} brought ${W[1]} ${W[2]} to ${this.name} for ${f}`);
    return took;
  }
  get world_(): Sector | null {
    return sectorOfLevel(this.z);
  }
  /** Goes up in their regard, and hears about it */
  warm(f: FactionId, n: number) {
    const S = this.with[f];
    const was = rankOf(S.regard);
    S.regard = Math.min(100, S.regard + n);
    const now = rankOf(S.regard);
    if (now <= was) return;
    const place = e(this.world_?.name ?? "this world");
    if (now === 3 && !this.kin) {
      this.kin = f;
      addInfluence(f, DECLARES, "contracts", `${this.who.declares}`);
      tellReach(`${this.name} has chosen`, `On ${place}, <b>${e(this.name)}</b> has declared for <b style='color:${FACTIONS[f].color}'>${e(FACTIONS[f].theName)}</b>. Flags come and go. This will be remembered.`, "sound/vm/space/trade_chime.ogg");
      return;
    }
    tellFaction(f, `<b>${e(this.name)}</b>, on ${place}, counts us as ${RANKS[now]} now.${now === 1 ? " They would tell us where things are, if we asked." : now === 2 ? " There is a crate for us, and they would lend us two of theirs to stand by a flag." : ""}`, "sound/vm/space/trade_chime.ogg");
  }
  /** What is on the cloth, and in any crate stood on it, and in the hands of whoever is asking */
  private heap(user: Mob): Atom[] {
    const out: Atom[] = [];
    const add = (A: Atom, deep: number) => {
      if (A instanceof Living || A === this.cloth) return;
      if (A.isType("/obj/item")) out.push(A);
      if (deep) for (const x of [...A.contents]) add(x, deep - 1);
    };
    for (const A of [...(this.cloth?.getTurf()?.contents ?? [])]) add(A, 2);
    for (const A of (user as Mob & { heldItems?(): (Item | null)[] }).heldItems?.() ?? []) if (A) add(A, 1);
    return out;
  }
  uiData(user: Mob): unknown {
    const f = factionOfMob(user);
    const s = this.world_;
    if (!f || !s) return { dead: true };
    const S = this.with[f];
    const W = this.want(f);
    const M = this.post(f);
    return {
      color: FACTIONS[f].color, name: this.name, icon: this.who.world, desc: this.who.desc, world: s.name,
      regard: Math.round(S.regard), rank: RANKS[rankOf(S.regard)], steps: [KNOWN, FRIEND, KIN], kin: this.kin ? { name: FACTIONS[this.kin].name, color: FACTIONS[this.kin].color } : null,
      others: FACTION_IDS.filter((o) => o !== f && this.with[o].regard > 0).map((o) => ({ name: FACTIONS[o].name, color: FACTIONS[o].color, regard: Math.round(this.with[o].regard) })),
      want: W ? { text: `${W[1]} ${W[2]}`, given: S.given, need: W[1], credits: W[3], ready: this.heap(user).some((A) => A.isType(W[0])) } : null,
      wait: W ? 0 : Math.ceil((S.next - world.time) / 10),
      ask: S.regard < KNOWN ? "They don't know us" : S.ask > world.time ? `${Math.ceil((S.ask - world.time) / 10)}s` : null,
      gift: S.gift ? "We have had it" : S.regard < FRIEND ? "For friends" : null, giftName: this.who.gift.name,
      hands: S.regard < FRIEND ? "For friends" : S.spare > world.time ? `${Math.ceil((S.spare - world.time) / 600)} min` : M ? null : "We hold nothing here", post: M?.place ?? null,
    };
  }
  /** Which of our flags here two people would do most good at */
  private post(f: FactionId): SurveyMarker | null {
    const all = markersOn(sectorOfLevel(this.z) ?? ({ levels: [] } as unknown as Sector)).filter((M) => M.holder === f);
    const kept = (M: SurveyMarker) => [...world.instancesOf(FrontierHand)].filter((L) => !L.destroyed && !L.stat && L.post === M).length;
    return all.sort((a, b) => kept(a) - kept(b))[0] ?? null;
  }
  uiAct(user: Mob, action: string): void {
    const f = factionOfMob(user);
    if (!f || !user.adjacent(this)) return;
    const S = this.with[f];
    if (action === "give") {
      if (!this.receive(f, user, this.heap(user))) this.say("I don't see it. On the cloth, if you would, or in a crate on it.");
    } else if (action === "ask") this.direct(f, user, S);
    else if (action === "gift" && !S.gift && S.regard >= FRIEND) {
      S.gift = true;
      const T = this.cloth?.getTurf() ?? this.getTurf()!;
      const box = world.spawn("/obj/structure/closet/crate", T, { name: `crate (${this.who.gift.name})` });
      for (const [type, n] of this.who.gift.contains) {
        if (type.startsWith("/obj/item/stack")) world.spawn<Stack>(type, box, { amount: n });
        else for (let i = 0; i < n; i++) world.spawn(type, box);
      }
      this.say("It isn't much. It's what there is.");
      log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} had ${this.who.gift.name} of ${this.name} for ${f}`);
    } else if (action === "hands") this.lend(f, S);
  }
  private direct(f: FactionId, user: Mob, S: Standing) {
    if (S.regard < KNOWN || S.ask > world.time) return;
    S.ask = world.time + ASKED;
    const T = this.getTurf()!;
    const D = discoveriesOn(this.world_!.levels).filter((x) => !x.loggedBy.includes(f)).sort((a, b) => Math.hypot(a.x - T.x, a.y - T.y) - Math.hypot(b.x - T.x, b.y - T.y))[0];
    if (!D) return this.say("You've seen everything I'd show anybody. You might know it better than I do.");
    const far = Math.max(Math.abs(D.x - T.x), Math.abs(D.y - T.y));
    this.say(`${pick(["There's something you ought to see.", "Has anybody shown you?", "I don't tell everyone this."])} ${far} paces ${bearing(T, D)}.`);
    user.toChat(`<span class='notice'>That is <b>${e(D.title)}</b>.</span>`);
  }
  private lend(f: FactionId, S: Standing) {
    const M = this.post(f);
    if (S.regard < FRIEND || S.spare > world.time || !M) return;
    S.spare = world.time + SPARED;
    const near = [...world.turfsInRange(M, 2)].filter((T) => T.isType("/turf/open") && !T.isBlocked());
    for (let i = 0; i < 2; i++) {
      const T = pick(near) ?? M.getTurf()!;
      const L = crewOf(f, i ? "hand" : "gunner", T);
      L.name = this.who.sends;
      L.desc = `One of ${this.name}'s. They have said they'll stand here, and here they are.`;
      L.post = M;
    }
    this.say(`I'll send word. There'll be two at ${M.place} before you're back at your ship.`);
    tellFaction(f, `Two of ${e(this.name)}'s people are standing by our flag at <b>${e(M.place)}</b>.`);
  }
}
for (const N of NEIGHBOURS) registerType(`${FOLK}/neighbour_${N.world}`, class extends Local { override type = `${FOLK}/neighbour_${N.world}`; });

export const locals = (): Local[] => [...world.instancesOf(Local)].filter((L) => !L.destroyed && !!L.loc);
export const localOf = (id: string) => locals().find((L) => L.who.world === id) ?? null;

/** Each by the marker they keep near, with room for the cloth */
export function startNeighbours() {
  for (const N of NEIGHBOURS) {
    const s = sectors.get(N.world);
    if (!s) continue;
    const all = markersOn(s);
    const M = all.find((x) => x.place === N.by) ?? all.find((x) => x.pays === "credits") ?? all[0];
    if (!M) continue;
    const ground: Turf[] = N.within ? s.levels.flatMap((z) => world.level(z)!.turfs.filter((T): T is Turf => T?.area.type === N.within && T!.isType("/turf/open") && !T!.isBlocked())) : [...ways(M, 9).keys()];
    // Not where a ship comes down
    const pads = [...world.instancesOf(DockingPort)].filter((P) => P.isType("/obj/docking_port/stationary") && s.levels.includes(P.z)).map((P) => ({ z: P.z, c: P.returnCoords() }));
    const under = (T: Turf) => pads.some((P) => P.z === T.z && T.x >= Math.min(P.c[0], P.c[2]) - 1 && T.x <= Math.max(P.c[0], P.c[2]) + 1 && T.y >= Math.min(P.c[1], P.c[3]) - 1 && T.y <= Math.max(P.c[1], P.c[3]) + 1);
    const near = ground.filter((T) => !under(T) && !T.contents.some((A) => A.density || A.isType("/obj/machinery/door") || A.isType("/obj/structure/mineral_door")) && Math.max(Math.abs(T.x - M.x), Math.abs(T.y - M.y)) >= 3);
    const free = new Set(near);
    const beside = (T: Turf) => [world.turfAt(T.x + 1, T.y, T.z), world.turfAt(T.x - 1, T.y, T.z)].find((X) => X && free.has(X) && !X.contents.some((A) => A.isType("/obj"))) ?? null;
    // Where people can still get by: not in a doorway or a passage
    const open = (T: Turf) => [...world.turfsInRange(T, 1)].filter((X) => free.has(X)).length >= 7;
    const T = shuffle(near.filter((x) => open(x) && beside(x)))[0] ?? shuffle(near.filter((x) => beside(x)))[0];
    if (!T) {
      info(`the Reach: no room for ${N.name} by ${M.place}`);
      continue;
    }
    const L = world.spawn<Local>(`${FOLK}/neighbour_${N.world}`, T);
    L.cloth = world.spawn<Structure>(`${CLOTH}/${N.world}`, beside(T)!);
  }
}
// What else they hear about
const camped = campHooks.cleared;
campHooks.cleared = (s, f) => (camped(s, f), localOf(s.id)?.warm(f, WORTH.camp));
const cured = ailmentHooks.found;
ailmentHooks.found = (id, f) => (cured(id, f), localOf(id)?.warm(f, WORTH.cure));
const mapped = trigHooks.mapped;
trigHooks.mapped = (s, f) => (mapped(s, f), localOf(s.id)?.warm(f, WORTH.map));
