import type { AudioProcessorOptions } from 'livekit-client'
import type { RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor'

// Both the local meter and the published track use this signal path.
export class MicrophonePath {
  private source: MediaStreamAudioSourceNode
  private node?: RnnoiseWorkletNode
  private revision = 0
  readonly gain: GainNode

  constructor(
    private context: AudioContext,
    private track: MediaStreamTrack,
    private notify: (message: string) => void,
  ) {
    this.source = context.createMediaStreamSource(new MediaStream([track]))
    this.gain = context.createGain()
    this.source.connect(this.gain)
  }

  private disconnectFilter() {
    this.source.disconnect()
    if (this.node) {
      this.node.onprocessorerror = null
      this.node.disconnect()
      this.node.destroy()
      this.node = undefined
    }
  }

  async filter(enabled: boolean) {
    if (enabled && this.node) return
    const revision = ++this.revision
    this.notify('')
    if (!enabled) {
      if (this.node) {
        this.disconnectFilter()
        this.source.connect(this.gain)
      }
      return
    }
    const fallback = async () => {
      if (this.revision !== revision) return
      this.disconnectFilter()
      this.source.connect(this.gain)
      try {
        await this.track.applyConstraints({
          ...this.track.getConstraints(),
          noiseSuppression: true,
        })
        if (this.revision === revision)
          this.notify(
            'RNNoise недоступен. Используется шумоподавление браузера.',
          )
      } catch {
        if (this.revision === revision)
          this.notify(
            'RNNoise недоступен. Микрофон работает без шумоподавления.',
          )
      }
    }
    try {
      const { createDenoiser } = await import('./rnnoise')
      if (this.revision !== revision) return
      const node = await createDenoiser(this.context)
      if (this.revision !== revision) {
        node.destroy()
        return
      }
      this.disconnectFilter()
      this.node = node
      node.onprocessorerror = () => void fallback()
      this.source.connect(node).connect(this.gain)
    } catch {
      await fallback()
    }
  }

  destroy() {
    this.revision++
    this.disconnectFilter()
    this.gain.disconnect()
  }
}

export class MicrophoneProcessor {
  name = 'SpaceVoice microphone'
  processedTrack?: MediaStreamTrack
  private path?: MicrophonePath
  private ownContext?: AudioContext
  private muted = false
  private volume = 100
  private enabled = false
  constructor(private notify: (message: string) => void) {}
  setMuted(muted: boolean) {
    this.muted = muted
    if (!this.path) return
    const { gain, context } = this.path.gain
    gain.cancelScheduledValues(context.currentTime)
    gain.setValueAtTime(muted ? 0 : this.volume / 100, context.currentTime)
  }
  setVolume(volume: number) {
    this.volume = volume
    if (this.path && !this.muted)
      this.path.gain.gain.setTargetAtTime(
        volume / 100,
        this.path.gain.context.currentTime,
        0.01,
      )
  }
  async setFilter(enabled: boolean) {
    this.enabled = enabled
    await this.path?.filter(enabled)
  }
  async init({ track, audioContext }: AudioProcessorOptions) {
    // Let Web Audio resample the source if the output device runs at 44.1 kHz.
    if (audioContext.sampleRate !== 48000) {
      this.ownContext = new AudioContext({ sampleRate: 48000 })
      await this.ownContext.resume()
    }
    const context = this.ownContext ?? audioContext
    const path = new MicrophonePath(context, track, this.notify)
    this.path = path
    path.gain.gain.value = this.muted ? 0 : this.volume / 100
    const output = context.createMediaStreamDestination()
    path.gain.connect(output)
    this.processedTrack = output.stream.getAudioTracks()[0]
    await path.filter(this.enabled)
  }
  async restart(options: AudioProcessorOptions) {
    await this.destroy()
    await this.init(options)
  }
  async destroy() {
    this.path?.destroy()
    this.processedTrack?.stop()
    this.path = undefined
    this.processedTrack = undefined
    const context = this.ownContext
    this.ownContext = undefined
    await context?.close()
  }
}
