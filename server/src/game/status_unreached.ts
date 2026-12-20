// Status effects the original defines but nothing in it applies (datums/status_effects/buffs.dm): shadow mend with
// its void price, and Inath-neq's endowment. They are here so that whatever applies them finds them working.
import { escapeHtml as e } from "../engine/atom";
import { Trait } from "../engine/traits";
import { log, LogCategory } from "../log";
import { applyStatus, defineStatus } from "./status_effects";

const ENDOWMENT_SOURCE = "inathneqs_endowment";

// /datum/status_effect/shadow_mend: a quick, powerful heal that is paid for afterwards
defineStatus({
  id: "shadow_mend",
  duration: 30,
  alert: "shadow_mend",
  apply(s) {
    const o = s.owner;
    o.visibleMessage(`<span class='notice'>Violet light wraps around ${e(o.name)}'s body!</span>`, "<span class='notice'>Violet light wraps around your body!</span>", undefined, o);
    o.playSound("sound/magic/teleport_app.ogg", 50, true);
  },
  tick(s) {
    s.owner.adjustBruteLoss(-15);
    s.owner.adjustFireLoss(-15);
  },
  remove(s) {
    const o = s.owner;
    o.visibleMessage(`<span class='warning'>The violet light around ${e(o.name)} glows black!</span>`, "<span class='warning'>The tendrils around you cinch tightly and reap their toll...</span>", undefined, o);
    o.playSound("sound/magic/teleport_diss.ogg", 50, true);
    applyStatus(o, "void_price");
  },
});

// /datum/status_effect/void_price: the price of healing with void energy, 3 brute every three seconds for thirty
defineStatus({
  id: "void_price",
  duration: 300,
  tickInterval: 30,
  alert: "void_price",
  tick(s) {
    s.owner.client?.sendSound({ file: "sound/magic/summon_karp", volume: 25 });
    s.owner.adjustBruteLoss(3);
  },
});

// /datum/status_effect/inathneqs_endowment: fifteen seconds of invulnerability and stun absorption
defineStatus({
  id: "inathneqs_endowment",
  duration: 150,
  alert: "inathneqs_endowment",
  apply(s) {
    const o = s.owner;
    log(LogCategory.Attack, `${o.userkey}/${o.name} gained Inath-neq's invulnerability`);
    o.visibleMessage(`<span class='warning'>${e(o.name)} shines with azure light!</span>`, "<span class='notice'>You feel Inath-neq's power flow through you! You're invincible!</span>", undefined, o);
    o.color = "#1E8CE1";
    o.fullyHeal();
    o.addStunAbsorption("inathneq", 150, 2, "'s flickering blue aura momentarily intensifies!", "Inath-neq's power absorbs the stun!", " glowing with a flickering blue light!");
    o.traits.add(Trait.Godmode, ENDOWMENT_SOURCE);
    // animate(color = oldcolor) fades the blue over the fifteen seconds; update_atom_colour() settles it
    o.addTimer(() => o.updateAtomColour(), 150);
    o.playSound("sound/magic/ethereal_enter.ogg", 50, true);
  },
  remove(s) {
    const o = s.owner;
    log(LogCategory.Attack, `${o.userkey}/${o.name} lost Inath-neq's invulnerability`);
    o.visibleMessage(`<span class='warning'>The light around ${e(o.name)} flickers and dissipates!</span>`, "<span class='boldwarning'>You feel Inath-neq's power fade from your body!</span>", undefined, o);
    o.traits.delete(Trait.Godmode, ENDOWMENT_SOURCE);
    o.playSound("sound/magic/ethereal_exit.ogg", 50, true);
  },
});
