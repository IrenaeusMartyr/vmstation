// The reagent holder's flags (code/__DEFINES/reagents.dm): what other containers, droppers and syringes may do with
// its contents, and what an examiner sees of them

export enum ReagentFlag {
  None = 0,
  /** INJECTABLE: droppers and syringes can add to it */
  Injectable = 1 << 0,
  /** DRAWABLE: syringes can take from it */
  Drawable = 1 << 1,
  /** REFILLABLE: any reagent container can add to it */
  Refillable = 1 << 2,
  /** DRAINABLE: any reagent container can take from it */
  Drainable = 1 << 3,
  /** TRANSPARENT: its reagents can be seen */
  Transparent = 1 << 4,
  /** AMOUNT_VISIBLE: not transparent, but how much is in it can be seen */
  AmountVisible = 1 << 5,
  /** NO_REACT: the contents don't react with each other */
  NoReact = 1 << 6,
  /** OPENCONTAINER: a glass, beaker or bucket; fill it, pour from it, see into it */
  OpenContainer = Refillable | Drainable | Transparent,
}
