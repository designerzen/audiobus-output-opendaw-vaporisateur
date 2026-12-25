import { DeviceFields, PointerField } from "@opendaw/lib-box"
import { AudioData } from "@opendaw/lib-dsp"
import { UUID } from "@opendaw/lib-std"
import {
	InstrumentFactories,
	PluginBoxes,
	PluginDevices,
	ScriptCompiler
} from "@opendaw/studio-adapters"
import { AudioFileBox, SoundfontFileBox } from "@opendaw/studio-boxes"
import type { Project } from "@opendaw/studio-core"

// Apparat ships without a program. This small electric piano runs in its own script processor.
const piano = `
class Processor {
	voices = new Map()
	noteOn(pitch, velocity, cent, id) {
		const step = 2 * Math.PI * 440 * 2 ** ((pitch - 69 + cent / 100) / 12) / sampleRate
		this.voices.set(id, { step, velocity, phase: 0, gain: 1, tine: velocity, release: false })
	}
	noteOff(id) {
		const voice = this.voices.get(id)
		if (voice) voice.release = true
	}
	reset() {
		for (const voice of this.voices.values()) voice.release = true
	}
	process([left, right], { s0, s1 }) {
		const fade = Math.exp(-1.6 / sampleRate)
		const release = Math.exp(-24 / sampleRate)
		const damp = Math.exp(-7 / sampleRate)
		for (const [id, v] of this.voices) {
			for (let i = s0; i < s1; i++) {
				const tone = Math.sin(v.phase + v.tine * Math.sin(3 * v.phase))
				const sample = 0.32 * v.gain * v.velocity * tone
				left[i] += sample
				right[i] += sample
				v.phase += v.step
				v.gain *= v.release ? release : fade
				v.tine *= damp
			}
			if (v.gain < 0.0001) this.voices.delete(id)
		}
	}
}`

export async function createApparat(project: Project) {
	const product = project.editing
		.modify(() => project.api.createInstrument(InstrumentFactories.Apparat))
		.unwrap()
	const compiler = ScriptCompiler.create({
		headerTag: "apparat",
		registryName: "apparatProcessors",
		functionName: "apparat"
	})
	await compiler.compile(project.env.audioContext, project.editing, product.instrumentBox, piano)
	return product
}

// Render isolated C4 samples in memory. Nano gets glass, Sampler has two velocity layers.
function sampleData(kind: "glass" | "soft" | "hard", buffer?: AudioBuffer) {
	if (buffer) {
		const audio = AudioData.create(
			buffer.sampleRate,
			buffer.length,
			Math.min(2, buffer.numberOfChannels)
		)
		audio.frames.forEach((channel, index) => channel.set(buffer.getChannelData(index)))
		return audio
	}
	const audio = AudioData.create(44100, 44100 * 2, 1)
	const glass = kind === "glass"
	const brightness = kind === "soft" ? 0.12 : 0.44
	for (let i = 0; i < audio.numberOfFrames; i++) {
		const t = i / audio.sampleRate
		const phase = 2 * Math.PI * 261.625565 * t
		const body = Math.sin(phase) * Math.exp(-(glass ? 2.8 : 5) * t)
		const strike = Math.sin(phase * (glass ? 2.71 : 4)) * Math.exp(-10 * t)
		audio.frames[0][i] = Math.min(1, t * 500) * (0.6 * body + brightness * strike)
	}
	return audio
}

export function sampleBank() {
	const samples = new Map<string, AudioData>()
	return {
		async fetch(
			uuid: UUID.Bytes
		): Promise<[AudioData, import("@opendaw/studio-adapters").SampleMetaData]> {
			const data = samples.get(UUID.toString(uuid))
			if (!data) throw new Error("Unknown openDAW sample")
			return [
				data,
				{
					name: "C4",
					bpm: 0,
					duration: data.numberOfFrames / data.sampleRate,
					sample_rate: data.sampleRate,
					origin: "import"
				}
			]
		},
		create(project: Project, key: "Nano" | "Sampler", buffer?: AudioBuffer) {
			const { api, boxGraph } = project
			const file = (kind: "glass" | "soft" | "hard") => {
				const uuid = UUID.generate()
				const data = sampleData(kind, buffer)
				samples.set(UUID.toString(uuid), data)
				return AudioFileBox.create(boxGraph, uuid, (box) => {
					box.fileName.setValue(buffer ? "Custom sample" : kind)
					box.endInSeconds.setValue(data.numberOfFrames / data.sampleRate)
				})
			}
			if (key === "Nano") {
				return api.createInstrument(InstrumentFactories.Nano, { attachment: file("glass") })
			}
			const product = api.createInstrument(InstrumentFactories.Sampler)
			const zones = PluginBoxes.fieldAt(product.instrumentBox, "zones")
			const [group] = PluginBoxes.collect(
				PluginBoxes.fieldAt(product.instrumentBox, "groups")
			)
			const add = (kind: "soft" | "hard", velocityLow: number, velocityHigh: number) => {
				const zone = PluginBoxes.append(
					boxGraph,
					["SamplerZoneBox"],
					"SamplerZoneBox",
					zones
				)
				DeviceFields.typed(zone, "group", PointerField).refer(
					PluginBoxes.fieldAt(group, "zones")
				)
				DeviceFields.typed(zone, "file", PointerField).refer(file(kind))
				PluginDevices.applyCreate(zone, { velocityLow, velocityHigh }, {})
			}
			add("soft", 1, buffer ? 127 : 79)
			if (!buffer) add("hard", 80, 127)
			return product
		}
	}
}

export function createSoundfont(project: Project) {
	const attachment = SoundfontFileBox.create(project.boxGraph, UUID.generate(), (box) => {
		box.fileName.setValue("Instrument.sf2")
	})
	return project.api.createInstrument(InstrumentFactories.Soundfont, { attachment })
}