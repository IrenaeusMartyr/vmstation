// The genetic sequence scanner (devices/scanners.dm /obj/item/sequence_scanner): scan someone to copy their gene
// sequences into its buffer, use it in hand to read one out in blocks. Tap it on a DNA console to update which genes
// it can name; the ones research hasn't discovered show only as their "Mutation #N" alias
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { prompts } from "../input";
import { initial } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { addFingerprint } from "../forensics";
import { Carbon } from "../mobs/human";
import { getDNA, hasDNA, DNA_MUTATION_BLOCKS } from "./dna";
import { getInitializedMutation, discoveredMutations } from "./mutation";

const e = escapeHtml;

export class SequenceScanner extends Item {
  /** attack_self_tk() */
  override attackSelfTk(_user: Mob) {}
  override type = "/obj/item/sequence_scanner";
  /** The console's discovered mutations, as of the last time it was synced */
  discovered = new Set<string>();
  /** mutation id -> sequence */
  buffer: Map<string, string> | null = null;
  ready = true;
  cooldown = 20000;
  override async attack(target: Mob, user: Mob) {
    addFingerprint(this, user);
    const living = target as Mob & { hasTrait?(t: Trait): boolean };
    // no scanning if its a husk or DNA-less Species
    if (!living.hasTrait?.(Trait.RadImmune) && !living.hasTrait?.(Trait.BadDna)) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} analyzes ${e(target.name)}'s genetic sequence.</span>`, `<span class='notice'>You analyze ${e(target.name)}'s genetic sequence.</span>`);
      this.geneScan(target, user);
    } else user.visibleMessage(`<span class='notice'>${e(user.name)} failed to analyse ${e(target.name)}'s genetic sequence.</span>`, `<span class='warning'>${e(target.name)} has no readable genetic sequence!</span>`);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isType("/obj/machinery/computer/scan_consolenew")) return;
    user.toChat(`<span class='notice'>${e(this.name)} database updated.</span>`);
    this.discovered = discoveredMutations;
  }
  /** gene_scan() */
  geneScan(c: Mob, user: Mob) {
    if (!(c instanceof Carbon) || !hasDNA(c)) return;
    // The subject's own index, as the original keeps the list itself
    this.buffer = getDNA(c).mutationIndex;
    user.toChat(`<span class='notice'>Subject ${e(c.name)}'s DNA sequence has been saved to buffer.</span>`);
    for (const A of this.buffer.keys()) user.toChat(`<span class='notice'>${e(this.getDisplayName(A))}</span>`);
  }
  /** get_display_name() */
  getDisplayName(mutation: string): string {
    const HM = getInitializedMutation(mutation);
    if (!HM) return "ERROR";
    if (this.discovered.has(mutation)) return `${HM.name} (${HM.alias})`;
    return HM.alias;
  }

  override attackSelf(user: Mob) {
    void this.displaySequence(user);
  }

  /** display_sequence(): the chosen gene, in blocks */
  async displaySequence(user: Mob) {
    if (!this.buffer?.size || !this.ready) return;
    const options = [...this.buffer.keys()].map((A) => this.getDisplayName(A));
    const answer = await prompts.choose(user, "Sequence Analyzer", options);
    if (!answer || !this.ready || !(user instanceof Living) || !user.canUseTopic(this, true, false, true)) return;
    let sequence: string | undefined;
    // this physically hurts but i dont know what anything else short of an assoc list
    for (const A of this.buffer.keys()) {
      if (this.getDisplayName(A) === answer) {
        sequence = this.buffer.get(A);
        break;
      }
    }
    if (sequence) {
      let display = "";
      for (let i = 0; i <= sequence.length / DNA_MUTATION_BLOCKS - 1; i++) {
        if (i) display += "-";
        display += sequence.slice(i * DNA_MUTATION_BLOCKS, DNA_MUTATION_BLOCKS * (1 + i));
      }
      user.toChat(`<span class='boldnotice'>${e(display)}</span><br>`);
    }
    this.ready = false;
    this.iconState = `${this.iconState}_recharging`;
    this.changed();
    // TIMER_UNIQUE
    if (!this.rechargeTimer) this.rechargeTimer = this.addTimer(() => this.recharge(), this.cooldown);
  }
  private rechargeTimer: unknown = null;

  /** recharge() */
  recharge() {
    this.rechargeTimer = null;
    this.iconState = String(initial(this.type, "iconState") ?? "gene");
    this.ready = true;
    this.changed();
  }
}

registerType("/obj/item/sequence_scanner", SequenceScanner);
