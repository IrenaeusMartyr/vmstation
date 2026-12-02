// The AI Commands verbs (ai.dm, eye.dm, tracking.dm). Kept apart from the AI mob so that the verb list loads first
import type { Player } from "../../net/player";
import { AI } from "../mobs/silicon";
import { addVerb } from "../verbs";
import { prompts } from "../input";

// AI Commands
const isAI = (p: Player) => p.mob instanceof AI;
addVerb({ name: "ai_show_cameras", label: "Show Camera List", category: "AI Commands", available: isAI, run: (p) => void (p.mob as AI).showCameraList() });
addVerb({ name: "ai_alerts", label: "Show Alerts", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).aiAlerts() });
addVerb({ name: "ai_camera_light", label: "Toggle Camera Lights", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).toggleCameraLight() });
addVerb({ name: "ai_anchor", label: "Toggle Floor Bolts", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).toggleAnchor() });
addVerb({ name: "ai_network", label: "Jump To Network", category: "AI Commands", available: isAI, run: (p) => void (p.mob as AI).aiNetworkChange() });
addVerb({ name: "ai_acceleration", label: "Toggle Camera Acceleration", category: "AI Commands", available: isAI, run: (p) => (p.mob as AI).toggleAcceleration() });
addVerb({
  name: "ai_track",
  label: "Track With Camera",
  category: "AI Commands",
  available: isAI,
  run: async (p) => {
    const ai = p.mob as AI;
    const list = ai.trackableMobs();
    const choice = await prompts.choose(ai, "Track who?", [...list.keys()]);
    const target = choice ? list.get(choice) : null;
    if (target) ai.aiActualTrack(target);
  },
});

