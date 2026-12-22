// The first of the Dandelion's sleepers to be woken (a departure, docs/2026-12-21-frontier.md; towns.ts): two dozen people
// with a trade each, who come down in the pods they have slept forty years in and make a town of wherever they are let
// out. Their sprites are drawn by tools/scripts/art/make_frontier_town_icons.py, under their ids.

export type TradeId = "farmer" | "builder" | "cook" | "nurse" | "watch" | "miner" | "tinker" | "teacher" | "fiddler";
export const TOWN_TRADES: Record<TradeId, { name: string; does: string }> = {
  farmer: { name: "Farmer", does: "digs plots, tends them and fills the larder" },
  builder: { name: "Builder", does: "puts up lamps, benches and fences, and mends what is broken" },
  cook: { name: "Cook", does: "makes the larder go half as far again" },
  nurse: { name: "Nurse", does: "treats whoever is hurt, out of the medicine chest" },
  watch: { name: "Watch", does: "walks the bounds with a gun and sees off what comes" },
  miner: { name: "Miner", does: "puts by crates of ore for the ship to sell" },
  tinker: { name: "Tinker", does: "makes things worth credits at the bench" },
  teacher: { name: "Teacher", does: "keeps the school, and makes the town worth more influence" },
  fiddler: { name: "Fiddler", does: "keeps everybody's spirits up" },
};
export interface Sleeper {
  id: string;
  name: string;
  trade: TradeId;
  /** On the plate of the pod */
  about: string;
  wake: string;
  lines: string[];
}
export const SLEEPERS: Sleeper[] = [
  { id: "wenna", name: "Wenna Thackery", trade: "farmer", about: "Farmer. Packed eleven kinds of bean and one change of clothes.", wake: "Is that dirt? Is that really dirt? Let me down.", lines: ["Beans don't care what planet it is.", "It wants rain. Or it's had too much. It's one or the other.", "I dreamt about this row. It was straighter."] },
  { id: "osk", name: "Osk Vandermeer", trade: "farmer", about: "Farmer. His family lost a farm to the sea, twice.", wake: "How far are we from the water? Further, please.", lines: ["Good drainage. You don't know what that means to me.", "My father would have put the gate there. That's why it's here.", "Shh. You can hear it growing. No, that's my stomach."] },
  { id: "pilar", name: "Pilar Quintanilla", trade: "farmer", about: "Farmer and beekeeper. The bees are in with her. They know her.", wake: "Slowly. Slowly! The bees wake up when I do.", lines: ["Tell the bees. You always tell the bees.", "They like you. If they didn't you would know.", "The flowers here have the wrong number of petals. We'll manage."] },
  { id: "dob", name: "Dob", trade: "farmer", about: "Farmer. Signed the register with a drawing of a turnip.", wake: "Mm. Morning. Is it spring?", lines: ["Turnip.", "Mud's good. Mud's very good.", "You want to put a turnip in that."] },
  { id: "hettie", name: "Hettie Marsh", trade: "farmer", about: "Farmer, seventy-one. Refused to be told she was too old to go.", wake: "Forty years, and my knees are no better. Give me your arm.", lines: ["I've buried two husbands and a tractor. This is nothing.", "Stand up straight. You're growing in a town now.", "In my day we had to imagine the ground."] },
  { id: "jory", name: "Jory Pellow", trade: "builder", about: "Builder. Drew the plans for the green before anyone knew where it would be.", wake: "Right. Which way's north? Never mind, I'll build something and we'll call that north.", lines: ["Measure it, cut it, swear at it. That's the trade.", "A town's only a lot of doors facing each other.", "I've left room for a bandstand. There's always a bandstand."] },
  { id: "ama", name: "Ama Boateng", trade: "builder", about: "Builder. Mended the Dandelion's roof from inside for six years, then asked to be let sleep till there was a real one.", wake: "Is that sky? With nothing holding it up? Well. That's a design.", lines: ["If it leaks, it's a feature till I've finished my tea.", "Good joint, that. You could hang a bell off it.", "Nothing here is square. I'm trying to be all right with that."] },
  { id: "tolly", name: "Tolly Greaves", trade: "builder", about: "Builder's boy when he lay down. Still is.", wake: "Did we land? Did I miss the landing? Aw!", lines: ["I made that. That bit there. The other bit was the wind.", "Can I name a street?", "I've put my initials under the bench. Don't tell."] },
  { id: "rosalind", name: "Rosalind Achterberg", trade: "cook", about: "Cook. Has the starter for a loaf that is older than the ship.", wake: "Where's the jar? Is the jar all right? Then so am I.", lines: ["Sit. Eat. Then tell me about it.", "It's stew. Don't ask it questions.", "The bread's a hundred and ten. Say good morning to it."] },
  { id: "bao", name: "Bao Lin Tremaine", trade: "cook", about: "Cook. Won the ring's dumpling contest four years running. There was one other entrant.", wake: "Mm. I can smell what you had for lunch. We need to talk about that.", lines: ["A town with one good cook will forgive a bad mayor.", "I can do nine things with a bean. Seven of them are nice.", "More pepper. It's always more pepper."] },
  { id: "imelda", name: "Sister Imelda Roux", trade: "nurse", about: "Nurse. Can find a vein in the dark, and has.", wake: "Tongue out. Not me, you. Good. Now I'm awake.", lines: ["That wants cleaning. Don't make that face.", "Drink something. Something else.", "I've seen worse. I've seen worse this morning."] },
  { id: "caspian", name: "Caspian Dray", trade: "nurse", about: "Nurse, and undertaker's son. Says the one taught him the other.", wake: "Everyone's pulse, please. In a line. It calms me.", lines: ["You're in very good colour. I notice colour.", "Breathe in. And the other one.", "Nobody's died here yet. I check every morning."] },
  { id: "marguerite", name: "Marguerite Stour", trade: "watch", about: "Watch. Kept the gate of the last harbour on the old coast until there was no harbour.", wake: "Who's on the gate? Nobody? Then I am.", lines: ["Quiet tonight. I don't write that down any more.", "Four paces, turn. Four paces, turn. You find your own thoughts out here.", "Halt. Oh, it's you. Carry on."] },
  { id: "emeka", name: "Emeka Strand", trade: "watch", about: "Watch. Twice champion of the ring at darts. Asked what the shotgun was for, and was told.", wake: "Do they have bears here? Nobody would ever tell me about the bears.", lines: ["If it's got teeth I'm not shaking its hand.", "I walk round it once an hour. It's a nice town from outside.", "Was that you? It'd better have been you."] },
  { id: "ilse", name: "Ilse Vantongeren", trade: "watch", about: "Watch. Retired from three wars, and has written one word about each.", wake: "Where is the high ground? Good. Put me on it.", lines: ["Not there. You make a shape against the sky.", "The word was 'mud'. The second one was also 'mud'.", "Sleep. That is what I'm for."] },
  { id: "gethin", name: "Gethin Powys", trade: "miner", about: "Miner. Nine generations of them, and he's the first to be asked nicely.", wake: "Give me a minute. Then give me a hole.", lines: ["There's tin under us. I can feel it in my fillings.", "The rock talks. It says 'ow', mostly.", "You don't fight the mountain. You owe it, that's all."] },
  { id: "sunniva", name: "Sunniva Holm", trade: "miner", about: "Miner. Dug the Dandelion's cellars, which weren't on the plans.", wake: "Which way is down? Splendid.", lines: ["Everyone needs a cellar. You'll thank me.", "I've found something shiny and I'm not telling.", "Roof's sound. I tapped it."] },
  { id: "percival", name: "Percival Okonkwo-Bright", trade: "tinker", about: "Tinker. Every clock on the ring was four minutes fast, and he was the reason.", wake: "What time is it? No: what time do we want it to be?", lines: ["It's not broken. It's having a think.", "I can make you a thing that does that. You'll need to stand back.", "Four minutes fast. So nobody's ever late. You're welcome."] },
  { id: "nadezhda", name: "Nadezhda Pike", trade: "tinker", about: "Tinker. Holds the patent on a kettle that apologises.", wake: "Don't touch my hands, they're worth more than the ship.", lines: ["Solder first. Regret later.", "The kettle said sorry this morning. I hadn't even filled it.", "There's always one screw over. That's the one that was wrong."] },
  { id: "aurelio", name: "Aurelio Finch-Hatton", trade: "teacher", about: "Teacher. Has the ship's whole library by heart, except the end of one book.", wake: "Good morning, class. Oh. You're all so tall.", lines: ["Eyes to the front. That includes the goat.", "Today we did rivers. Tomorrow we go and look at one. Imagine!", "If anyone finds out how it ends, please don't tell me quickly."] },
  { id: "thisbe", name: "Thisbe Lockhart", trade: "teacher", about: "Teacher. Taught the ring's children the names of forty birds none of them had seen.", wake: "Is there birdsong? Hush. Hush! ... Oh, there it is.", lines: ["That isn't a finch. We'll have to call it something.", "Sums before breakfast. It builds an appetite.", "The little ones have named the hill. I can't repeat it."] },
  { id: "corin", name: "Corin Mallow", trade: "fiddler", about: "Fiddler. Slept with the fiddle, on doctor's advice.", wake: "She'll be out of tune. Forty years! So will I.", lines: ["This one's called 'The Landing'. I've had a while to work on it.", "Dance, or I'll play the sad one.", "You're tapping your foot. I saw."] },
  { id: "ottilie", name: "Ottilie Wren", trade: "fiddler", about: "Sings. Was asked to stop once, by one man, in 2461, and still mentions it.", wake: "Mi mi mi. Mi? Mi! Thank heaven.", lines: ["There's an echo off that hill. We're going to be very happy together.", "I take requests. I don't play them.", "He said 'a bit loud'. A bit!"] },
  { id: "bartholomew", name: "Bartholomew Tuck", trade: "cook", about: "Brewer, which he will tell you is a kind of cook.", wake: "First things first: is there barley?", lines: ["It's not ready. It's not ready. ... It might be ready.", "Water's for washing the barrel.", "A town's not a town till somebody's been asked to leave a pub."] },
];
