import { createVaporisateurEngine, type VaporisateurEngine } from "./vaporisateur-engine.ts"
import { instrumentName, instruments, type InstrumentKey } from "./instruments.ts"

/** Output trim (+12 dB) that matches Vaporisateur's loudness to audiobus's other engines. */
export const VAPORISATEUR_TRIM = 10 ** (12 / 20)

/** Convert MIDI velocity (0–127) to a bounded linear amplitude. */
const velocityToGain = (velocity: number): number =>
	Number.isFinite(velocity) ? Math.max(0, Math.min(127, velocity)) / 127 : 0

export interface VaporisateurOptions {
	title?: string
	gain?: number
	attack?: number
	decay?: number
	sustain?: number
	release?: number
	filterCutOff?: number
	filterResonance?: number
	/** Override the SDK's AudioWorklet module URL. */
	processorsUrl?: string
	sample?: AudioBuffer
	soundfont?: ArrayBuffer
	slideDuration?: number
	fadeDuration?: number
	oscillator?: { type: "sine" | "triangle" | "sawtooth" | "square" }
}

/** The existing two-argument constructor continues to create Vaporisateur. */
export default class OpenDAWInstrument {
	static ID = 0
	readonly uuid: string
	readonly options: Required<
		Omit<VaporisateurOptions, "title" | "processorsUrl" | "sample" | "soundfont">
	> &
		Pick<VaporisateurOptions, "title" | "processorsUrl" | "sample" | "soundfont">
	readonly output: GainNode
	readonly requiresConnectionControl = false
	readonly activeNotes = new Set<number>()
	#engine: VaporisateurEngine | null = null
	#source: Pick<VaporisateurOptions, "sample" | "soundfont"> = {}
	#fileName = ""
	#connecting: Promise<void> | null = null
	#generation = 0
	#timers = new Map<number, ReturnType<typeof setTimeout>>()

	constructor(
		readonly audioContext: BaseAudioContext,
		options: VaporisateurOptions = {},
		readonly key: InstrumentKey = "Vaporisateur"
	) {
		this.uuid = `OpenDAW${key}-${OpenDAWInstrument.ID++}`
		this.options = {
			// Leave extra headroom for drum transients at full MIDI velocity.
			gain: key.startsWith("OpenDrum") || key === "Playfield" ? 0.14 : 0.2,
			attack: 0.005,
			decay: 0.1,
			sustain: 0.5,
			release: 0.5,
			filterCutOff: 8000,
			filterResonance: 0.1,
			slideDuration: 0,
			fadeDuration: 0.02,
			oscillator: { type: "sawtooth" },
			...options
		}
		this.output = audioContext.createGain()
		this.output.gain.value = this.options.gain * VAPORISATEUR_TRIM
	}

	get name() {
		return "OpenDAW " + instrumentName(this.key)
	}
	get title() {
		return this.options.title ?? this.name
	}
	get description() {
		return instruments[this.key][0]
	}
	get isConnected() {
		return this.#engine !== null
	}
	get isHidden() {
		return false
	}
	get isNoteDown() {
		return this.activeNotes.size > 0
	}
	get now() {
		return this.audioContext.currentTime
	}
	get gain() {
		return this.options.gain
	}
	set gain(value: number) {
		if (!Number.isFinite(value)) {
			return
		}
		this.options.gain = Math.max(0, value)
		this.output.gain.cancelScheduledValues(this.now)
		this.output.gain.setTargetAtTime(
			this.options.gain * VAPORISATEUR_TRIM,
			this.now,
			Math.max(0.001, this.options.fadeDuration)
		)
	}
	get volume() {
		return this.gain
	}
	set volume(value: number) {
		this.gain = value
	}
	hasMidiOutput() {
		return false
	}
	hasAudioOutput() {
		return true
	}
	hasAutomationOutput() {
		return false
	}
	hasMpeOutput() {
		return false
	}
	hasOscOutput() {
		return false
	}
	hasSysexOutput() {
		return false
	}

	async connect(): Promise<void> {
		if (this.#engine) {
			return
		}
		if (this.#connecting) {
			return this.#connecting
		}
		const generation = this.#generation
		const connecting = (async () => {
			const engine = await createVaporisateurEngine(
				this.audioContext,
				{ ...this.options, ...this.#source },
				this.key
			)
			if (generation !== this.#generation) {
				engine.dispose()
				return
			}
			engine.output.connect(this.output)
			this.#engine = engine
		})()
		this.#connecting = connecting
		try {
			await connecting
		} finally {
			if (this.#connecting === connecting) {
				this.#connecting = null
			}
		}
	}

	get fileName() {
		return this.#fileName
	}

	/** Keep the current patch playable until its replacement is ready. */
	async loadFile(file: File): Promise<void> {
		if (!this.#engine || instruments[this.key][1] !== "sampling") {
			throw new Error("Select a connected openDAW sampler first")
		}
		const generation = ++this.#generation
		const bytes = await file.arrayBuffer()
		const source: Pick<VaporisateurOptions, "sample" | "soundfont"> = {}
		if (this.key === "Soundfont") {
			const { SoundBankLoader } = await import("spessasynth_core")
			// Validate before starting the worklet, which loads its bank asynchronously.
			SoundBankLoader.fromArrayBuffer(bytes)
			source.soundfont = bytes
		} else {
			source.sample = await this.audioContext.decodeAudioData(bytes)
		}
		if (generation !== this.#generation) return
		const next = await createVaporisateurEngine(
			this.audioContext,
			{ ...this.options, ...source },
			this.key
		)
		if (generation !== this.#generation) {
			next.dispose()
			return
		}
		next.output.connect(this.output)
		this.allNotesOff()
		this.#engine.dispose()
		this.#engine = next
		this.#source = source
		this.#fileName = file.name
	}

	noteOn(noteNumber: number, velocity = 127, _arp = null, delay = 0) {
		if (
			!Number.isInteger(noteNumber) ||
			noteNumber < 0 ||
			noteNumber > 127 ||
			!Number.isFinite(velocity)
		) {
			return
		}
		if (velocity <= 0) {
			this.noteOff(noteNumber)
			return
		}
		if (!this.#engine) {
			return
		}
		this.noteOff(noteNumber)
		this.activeNotes.add(noteNumber)
		const play = () => {
			this.#timers.delete(noteNumber)
			this.#engine?.noteOn(noteNumber, velocityToGain(velocity))
		}
		if (Number.isFinite(delay) && delay > 0) {
			this.#timers.set(noteNumber, setTimeout(play, delay * 1000))
		} else {
			play()
		}
	}

	noteOff(noteNumber: number) {
		const timer = this.#timers.get(noteNumber)
		if (timer !== undefined) {
			clearTimeout(timer)
			this.#timers.delete(noteNumber)
		}
		if (this.activeNotes.delete(noteNumber) && timer === undefined) {
			this.#engine?.noteOff(noteNumber)
		}
	}

	allNotesOff() {
		for (const note of this.activeNotes) {
			this.noteOff(note)
		}
		this.#engine?.panic()
	}

	async disconnect(): Promise<void> {
		this.#generation++
		this.allNotesOff()
		this.#engine?.dispose()
		this.#engine = null
		await this.#connecting
	}

	async dispose(): Promise<void> {
		this.#source = {}
		this.#fileName = ""
		this.output.disconnect()
		await this.disconnect()
	}
}