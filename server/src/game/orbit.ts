// How an orbiting atom is drawn: the orbiter component's begin_orbit() and SpinAnimation() (datums/components/orbiter.dm)
import type { FxPacket } from "@vmstation/shared";

type Steps = NonNullable<FxPacket["offsets"]>;

/**
 * orbit() and SpinAnimation() as the client's animate() steps: a quarter turn so the orbiter goes head first,
 * Translate(0, radius), then turned a segment at a time over the lap. Each step is that matrix reached in a straight
 * line, the sprite's offset and turn. The first step puts it at the top at once; the last comes back there a full turn
 * later, which the first step's turn then takes back by a circle, so each lap starts again without spinning back
 */
export function orbitSteps(radius: number, clockwise: boolean, lapDs: number, segments = 36): Steps {
  const ms = (lapDs * 100) / segments;
  const way = clockwise ? 1 : -1;
  const step = (i: number) => {
    const a = (2 * Math.PI * i) / segments;
    return { px: Math.round(way * Math.sin(a) * radius), py: Math.round(Math.cos(a) * radius), turn: way * (90 + (360 * i) / segments), ms };
  };
  return [{ ...step(0), ms: 0 }, ...Array.from({ length: segments }, (_, i) => step(i + 1))];
}
