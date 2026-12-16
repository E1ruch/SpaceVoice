import {
  loadRnnoise,
  RnnoiseWorkletNode,
} from '@sapphi-red/web-noise-suppressor'
import url from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'
import simdUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'
import worklet from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'

// Each context has its own AudioWorkletGlobalScope. Register the processor once
// per context, but share the immutable binary across calls and mic checks.
const registrations = new WeakMap<AudioContext, Promise<void>>()
let binary: Promise<ArrayBuffer> | undefined

export async function createDenoiser(context: AudioContext) {
  if (context.sampleRate !== 48000 || !context.audioWorklet)
    throw new Error('RNNoise requires a 48 kHz AudioWorklet')
  let registration = registrations.get(context)
  if (!registration) {
    registration = context.audioWorklet.addModule(worklet).catch((error) => {
      registrations.delete(context)
      throw error
    })
    registrations.set(context, registration)
  }
  binary ??= loadRnnoise(
    { url, simdUrl },
    { signal: AbortSignal.timeout(8000) },
  )
    .then((bytes) => {
      if (!WebAssembly.validate(bytes))
        throw new Error('Invalid RNNoise module')
      return bytes
    })
    .catch((error) => {
      binary = undefined
      throw error
    })
  const [wasmBinary] = await Promise.all([binary, registration])
  const node = new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary })
  node.channelCount = 1
  node.channelCountMode = 'explicit'
  return node
}
