// misc.dm's blood state and footprint defines: which kind of mess a decal is, and how much of it shoes pick up and
// leave behind

/** BLOOD_STATE_*: the kind of mess a decal, or a pair of shoes, carries */
export const enum BloodState {
  Human = "blood",
  Xeno = "xeno",
  Oil = "oil",
  NotBloody = "no blood whatsoever",
}
export const MAX_SHOE_BLOODINESS = 100;
export const BLOODY_FOOTPRINT_BASE_ALPHA = 150;
export const BLOOD_GAIN_PER_STEP = 100;
export const BLOOD_LOSS_PER_STEP = 5;
export const BLOOD_LOSS_IN_SPREAD = 20;
export const BLOOD_AMOUNT_PER_DECAL = 20;
