import { AnimationFrame } from "@opendaw/lib-dom"
import { ClassicWaveform } from "@opendaw/lib-dsp"
import { InstrumentFactories, PluginDevices } from "@opendaw/studio-adapters"
import { SdkAssets } from "@opendaw/studio-sdk"
import { WasmEngine } from "@opendaw/studio-core-wasm"
import { drumPads, type InstrumentKey } from "./instruments.ts"
import { createApparat, createSoundfont, sampleBank } from "./patches.ts"
import {
	AudioWorklets,
	GlobalSampleLoaderManager,
	GlobalSoundfontLoaderManager,
	PluginLoader,
	Project
} from "@opendaw/studio-core"
import type { VaporisateurOptions } from "./opendaw-vaporisateur.ts"

export interface VaporisateurEngine {
	output: AudioNode
	noteOn(note: number, velocity: number): void
	noteOff(note: number): void
	panic(): void
	dispose(): void
}

/** Vite's base URL when bundled with Vite, otherwise the site root. */
const baseUrl = (): string => (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/"

const worklets = new WeakMap<BaseAudioContext, Promise<AudioWorklets>>()
let engineCount = 0

async function loadWorklets(context: AudioContext, processorsUrl?: string) {
	const base = new URL(`${baseUrl()}opendaw`, document.baseURI).href
	await SdkAssets.install(base)
	// The SDK caches the compiled WASM globally, but registration belongs to each context.
	AudioWorklets.install(processorsUrl ?? SdkAssets.urls(base).processor)
	const installed = await AudioWorklets.createFor(context)
	if (!(await WasmEngine.ensureReady(context))) {
		throw new Error("Could not load the openDAW audio engine")
	}
	return installed
}

function createInstrument(
	project: Project,
	key: InstrumentKey,
	options: VaporisateurOptions,
	bank: ReturnType<typeof sampleBank>
) {
	const { api } = project
	if (key === "Nano" || key === "Sampler") return bank.create(project, key, options.sample)
	if (key === "Soundfont") return createSoundfont(project)
	if (key === "Surgeon") {
		const product = api.createInstrument(InstrumentFactories.Surgeon)
		// Off lets track notes drive the FM voice instead of the internal pattern.
		PluginDevices.applyCreate(product.instrumentBox, { slot: -1 }, {})
		return product
	}
	if (key === "Playfield") {
		const product = api.createInstrument(InstrumentFactories.Playfield)
		for (const [note, voice] of Object.entries(drumPads)) {
			const pad = api
				.createPlayfieldPad(product.instrumentBox, Number(note), InstrumentFactories[voice])
				.result()
			if (voice === "OpenDrumHat" && note === "46") {
				PluginDevices.applyCreate(pad.instrumentBox, { decay: 0.65 }, {})
			}
			if (voice === "OpenDrumTom") {
				PluginDevices.applyCreate(
					pad.instrumentBox,
					{ tune: 82 * 2 ** ((Number(note) - 41) / 12) },
					{}
				)
			}
		}
		return product
	}
	if (key === "InstrumentComposite") {
		const product = api.createInstrument(InstrumentFactories.InstrumentComposite)
		for (const layer of [InstrumentFactories.Neon, InstrumentFactories.Korpus]) {
			api.createCompositeLayer(product.instrumentBox, layer).result()
		}
		return product
	}
	if (key !== "Vaporisateur") {
		return api.createAnyInstrument(InstrumentFactories[key])
	}
	const product = api.createInstrument(InstrumentFactories.Vaporisateur)
	const waveforms = {
		sine: ClassicWaveform.sine,
		triangle: ClassicWaveform.triangle,
		sawtooth: ClassicWaveform.saw,
		square: ClassicWaveform.square
	}
	PluginDevices.applyCreate(
		product.instrumentBox,
		{
			attack: options.attack ?? 0.005,
			decay: options.decay ?? 0.1,
			sustain: options.sustain ?? 0.5,
			release: options.release ?? 0.5,
			cutoff: options.filterCutOff ?? 8000,
			resonance: options.filterResonance ?? 0.1,
			glideTime: options.slideDuration ?? 0,
			"oscillators.0.waveform": waveforms[options.oscillator?.type ?? "sawtooth"]
		},
		{}
	)
	return product
}

export async function createVaporisateurEngine(
	context: BaseAudioContext,
	options: VaporisateurOptions,
	key: InstrumentKey = "Vaporisateur"
): Promise<VaporisateurEngine> {
	if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
		throw new Error(
			"openDAW needs shared memory. Reload the page after enabling cross-origin isolation."
		)
	}
	if (!(context instanceof AudioContext) || !context.audioWorklet) {
		throw new Error("openDAW requires a live AudioContext with AudioWorklet support.")
	}
	let loading = worklets.get(context)
	if (!loading) {
		loading = loadWorklets(context, options.processorsUrl)
		worklets.set(context, loading)
		loading.catch(() => worklets.delete(context))
	}
	const audioWorklets = await loading
	const bank = sampleBank()
	const project = Project.new({
		audioContext: context,
		audioWorklets,
		sampleManager: new GlobalSampleLoaderManager(bank, { store: false }),
		soundfontManager: new GlobalSoundfontLoaderManager(
			{
				async fetch() {
					const { BasicSoundBank } = await import("spessasynth_core")
					const file = options.soundfont ?? BasicSoundBank.getSampleSoundBankFile()
					return [
						file,
						{
							name: "Instrument",
							size: file.byteLength,
							url: "",
							license: "",
							origin: "import"
						}
					]
				}
			},
			{ store: false }
		),
		get sampleService(): never {
			throw new Error("Sample import is unavailable")
		},
		get soundfontService(): never {
			throw new Error("Soundfont import is unavailable")
		}
	})
	let engine: ReturnType<typeof project.startAudioWorklet> | undefined
	let counted = false
	let disposed = false
	const dispose = () => {
		if (disposed) {
			return
		}
		disposed = true
		engine?.disconnect()
		project.terminate()
		if (counted && --engineCount === 0) {
			AnimationFrame.stop()
		}
		counted = false
	}
	try {
		const { audioUnitBox } =
			key === "Apparat"
				? await createApparat(project)
				: project.editing
						.modify(() => createInstrument(project, key, options, bank))
						.unwrap(`Could not create ${key}`)
		await PluginLoader.ensure(
			PluginLoader.idsOf(project.boxGraph.boxes().map((box) => box.name))
		)
		engine = project.startAudioWorklet()
		// Project.startAudioWorklet connects to the destination; the host owns routing.
		engine.disconnect()
		if (engineCount++ === 0) {
			AnimationFrame.start(window)
		}
		counted = true
		await new Promise<void>((resolve, reject) => {
			const node = engine!
			const failed = () => finish(new Error(`${key} audio processor failed to start`))
			const timeout = setTimeout(
				() => finish(new Error(`${key} audio processor startup timed out`)),
				15000
			)
			const finish = (error?: unknown) => {
				clearTimeout(timeout)
				node.removeEventListener("processorerror", failed)
				if (error) {
					reject(error)
				} else {
					resolve()
				}
			}
			node.addEventListener("processorerror", failed)
			const ready = async () => {
				await node.isReady()
				await node.queryLoadingComplete()
				// Loading the device module can itself enqueue a sample or bank request.
				if (key === "Soundfont" || key === "Sampler" || key === "Nano") {
					await node.queryLoadingComplete()
				}
			}
			ready().then(() => finish(), finish)
		})
		engine.wake()
		const uuid = audioUnitBox.address.uuid
		const held = new Set<number>()
		return {
			output: engine,
			noteOn: (pitch, velocity) => {
				engine!.wake()
				held.add(pitch)
				engine!.noteSignal({ type: "note-on", uuid, pitch, velocity })
			},
			noteOff: (pitch) => {
				held.delete(pitch)
				engine!.noteSignal({ type: "note-off", uuid, pitch })
			},
			panic: () => {
				// OpenDAW's panic deliberately crashes/restarts the worklet. MIDI
				// all-notes-off must retain the node connected to our mixer.
				for (const pitch of held) {
					engine!.noteSignal({ type: "note-off", uuid, pitch })
				}
				held.clear()
			},
			dispose
		}
	} catch (error) {
		dispose()
		throw error
	}
}