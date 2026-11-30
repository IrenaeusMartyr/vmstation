// Languages added by /vm/station. dm2types.py reads this folder after the original code,
// so these types are generated into server/data/types alongside the original ones.

/datum/language/sol_common
	name = "Sol Common"
	desc = "The language of old Earth. A mixture of English, Chinese and Russian."
	speech_verb = "says"
	whisper_verb = "whispers"
	key = "e"
	flags = TONGUELESS_SPEECH
	space_chance = 45
	sentence_chance = 5
	default_priority = 95
	icon = 'icons/vm/language.dmi'
	icon_state = "earth"
	syllables = list("tra", "nes", "ver", "lo", "ka", "mi", "dor", "sol", "terr", "ae", "ul", "ish", "eng", "lan", "es", "an", "da", "ri", "pol")

/datum/language/squipple
	name = "Squipple"
	desc = "The burbling, bubbly language of squidpeople."
	speech_verb = "burbles"
	ask_verb = "bubbles"
	exclaim_verb = "squelches"
	whisper_verb = "gurgles"
	key = "q"
	space_chance = 50
	sentence_chance = 5
	default_priority = 90
	icon = 'icons/vm/language.dmi'
	icon_state = "squid"
	syllables = list("blub", "squi", "pp", "gl", "orp", "lub", "bl", "ip", "squee", "plip", "glub", "ub", "oo", "pop")
