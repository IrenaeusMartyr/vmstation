# Understanding SS13 code

/vm/station used to be DreamMaker. Now it's TypeScript written in the same object oriented style, so if you knew the DM code you'll find your way around.

## Types
* `Datum` -> `Atom` -> `Movable` -> `Obj` / `Mob`, and `Turf`, `Area`. Same as DM.
* The **typetree** (`server/data/types/*.json`) has every og type path and its var defaults. When the game spawns `/obj/item/toolbox/mechanical`, it walks up the path until it finds a class someone registered (`registerType`), makes one of those, and applies the typetree vars. So you only write a class when the thing actually does something special.
* Var names are camelCase (`icon_state` -> `iconState`).

## Hooks
Instead of overriding procs in ten places, systems listen on `world.events` (`roundStart`, `mobDeath`, `preClick`, `hear`, `examinate`...). Look for `world.events.on(` to see who listens to what.

## Subsystems
Like the og Master Controller: `Master.add(new SomeSubsystem())`, each with a `wait` in deciseconds and a `fire()`.

## Where things live
| | |
|---|---|
| `server/src/engine` | atoms, the world, map loading, the type registry |
| `server/src/game` | everything gameplay: mobs, machines, items, antags, atmos, chemistry... |
| `server/src/net` | players, the Colyseus room |
| `client/src/game` | map rendering, hud, chat, windows |

[[Category:Meta]]
