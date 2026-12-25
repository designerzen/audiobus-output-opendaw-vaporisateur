/** Names match the keys in openDAW's InstrumentFactories. Keep metadata browser-independent. */
export const instruments = {
	Vaporisateur: [
		"Classic subtractive synth with two oscillators, a filter and an ADSR envelope",
		"synthesis"
	],
	Neon: ["CZ-style phase distortion synthesizer", "synthesis"],
	Tubular: ["Six-operator FM synthesizer", "fm"],
	Cubed: ["Monophonic acid bass with accents and slides", "synthesis"],
	Surgeon: ["Metallic FM synth for raw techno", "fm"],
	Korpus: ["Physical model of a resonating body", "physical"],
	Guitar: ["Physically modelled six-string guitar", "physical"],
	Apparat: ["Scripted polyphonic electric piano with a bright tine attack", "synthesis"],
	Nano: ["Single-sample instrument with a plucked glass sound", "sampling"],
	Sampler: ["Multisample instrument with a velocity-sensitive mallet patch", "sampling"],
	Soundfont: ["SoundFont player with a detuned saw patch", "sampling"],
	InstrumentComposite: ["Layered Neon and Korpus synths", "synthesis"],
	Playfield: ["openDrum kit mapped to General MIDI drum keys", "synthesis"],
	OpenDrumKick: ["Kick drum with a resonant low end", "synthesis"],
	OpenDrumSnare: ["Two tuned snare bodies with noise for the wires", "synthesis"],
	OpenDrumClap: ["Synthesized handclap with a room tail", "synthesis"],
	OpenDrumRim: ["Short resonant rimshot", "synthesis"],
	OpenDrumTom: ["Tuned tom with layered resonances", "synthesis"],
	OpenDrumHat: ["Six-oscillator hi-hat", "synthesis"],
	OpenDrumCymbal: ["Metallic cymbal with three decay bands", "synthesis"],
	OpenDrumBell: ["Two pulse oscillators through a band-pass filter", "synthesis"],
	OpenDrumShaker: ["Filtered noise shaker", "synthesis"],
	OpenDrumPerc: ["Percussion with falling pitch and FM depth", "fm"]
} as const

export type InstrumentKey = keyof typeof instruments

export const instrumentName = (key: InstrumentKey) =>
	key === "InstrumentComposite" ? "Composite" : key.replace(/^OpenDrum/, "openDrum ")

export const drumPads = {
	35: "OpenDrumKick",
	36: "OpenDrumKick",
	37: "OpenDrumRim",
	38: "OpenDrumSnare",
	39: "OpenDrumClap",
	40: "OpenDrumSnare",
	41: "OpenDrumTom",
	42: "OpenDrumHat",
	43: "OpenDrumTom",
	44: "OpenDrumHat",
	45: "OpenDrumTom",
	46: "OpenDrumHat",
	47: "OpenDrumTom",
	48: "OpenDrumTom",
	49: "OpenDrumCymbal",
	50: "OpenDrumTom",
	51: "OpenDrumCymbal",
	52: "OpenDrumCymbal",
	53: "OpenDrumBell",
	54: "OpenDrumShaker",
	55: "OpenDrumCymbal",
	56: "OpenDrumBell",
	57: "OpenDrumCymbal",
	58: "OpenDrumPerc",
	59: "OpenDrumCymbal",
	60: "OpenDrumPerc",
	61: "OpenDrumPerc",
	70: "OpenDrumShaker",
	82: "OpenDrumShaker"
} as const