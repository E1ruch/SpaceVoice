// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { VoiceRoom } from './VoiceRoom'
import { defaults } from './voicePreferences'

const harness = vi.hoisted(() => {
  const handlers = new Map<string, (...args: any[]) => void>()
  const track = { mediaStreamTrack: { enabled: true } }
  const publication = {
    track,
    mute: vi.fn(async () => {
      localParticipant.isMicrophoneEnabled = false
    }),
  }
  const localParticipant = {
    getTrackPublication: () => publication,
    name: 'Пилот',
    identity: 'test',
    isMicrophoneEnabled: false,
    setMicrophoneEnabled: vi.fn(async (value: boolean) => {
      localParticipant.isMicrophoneEnabled = value
    }),
  }
  const room = {
    on: (event: string, callback: (...args: any[]) => void) => {
      handlers.set(event, callback)
      return room
    },
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    removeAllListeners: () => handlers.clear(),
    canPlaybackAudio: true,
    localParticipant,
    remoteParticipants: new Map(),
  }
  return { room, handlers, track, publication }
})
vi.mock('livekit-client', () => ({
  Room: class {
    constructor() {
      return harness.room
    }
  },
  RoomEvent: new Proxy({}, { get: (_, name) => name }),
  Track: { Kind: { Audio: 'audio' }, Source: { Microphone: 'microphone' } },
}))
const channel = {
  id: 'test-room',
  space_id: 'test-space',
  kind: 'voice' as const,
  name: 'Голос',
  private: true,
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  harness.room.localParticipant.isMicrophoneEnabled = false
  harness.track.mediaStreamTrack.enabled = true
})

test('starts with the microphone on, attaches audio once, preserves mic state on reconnect and detaches on leave', async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      server_url: 'ws://localhost:7880',
      participant_token: 'test',
    }),
  )
  vi.stubGlobal('fetch', fetcher)
  const close = vi.fn()
  render(<VoiceRoom channel={channel} close={close} />)
  await screen.findByText('Подключено')
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(
    harness.room.localParticipant.setMicrophoneEnabled,
  ).toHaveBeenCalledExactlyOnceWith(true)
  const audio = document.createElement('audio')
  const track = {
    kind: 'audio',
    attach: vi.fn(() => audio),
    detach: vi.fn(() => [audio]),
  }
  act(() => {
    harness.handlers.get('TrackSubscribed')?.(track)
    harness.handlers.get('TrackSubscribed')?.(track)
  })
  expect(track.attach).toHaveBeenCalledTimes(1)
  await screen.findByRole('button', { name: 'Выключить микрофон' })
  act(() => {
    harness.handlers.get('Reconnecting')?.()
  })
  const stop = screen.getByRole('button', {
    name: 'Выключить микрофон',
  }) as HTMLButtonElement
  expect(stop.disabled).toBe(false)
  fireEvent.click(stop)
  expect(harness.track.mediaStreamTrack.enabled).toBe(false)
  await waitFor(() => expect(harness.publication.mute).toHaveBeenCalledOnce())
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'Включить микрофон',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true),
  )
  // Simulate a newly republished track coming back enabled during recovery.
  harness.room.localParticipant.isMicrophoneEnabled = true
  harness.track.mediaStreamTrack.enabled = true
  act(() => {
    harness.handlers.get('LocalTrackPublished')?.()
  })
  expect(harness.track.mediaStreamTrack.enabled).toBe(false)
  act(() => {
    harness.handlers.get('Reconnected')?.()
  })
  expect(
    (
      screen.getByRole('button', {
        name: 'Включить микрофон',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false)
  expect(
    harness.room.localParticipant.setMicrophoneEnabled,
  ).toHaveBeenCalledExactlyOnceWith(true)
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }))
  expect(track.detach).toHaveBeenCalledOnce()
  expect(audio.isConnected).toBe(false)
  expect(close).toHaveBeenCalledOnce()
  expect(harness.room.disconnect).toHaveBeenCalledOnce()
})

test('leaving during the token request does not connect even when the response arrives late', async () => {
  let complete!: (response: Response) => void
  const blocked = new Promise<Response>((resolve) => {
    complete = resolve
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => blocked),
  )
  render(<VoiceRoom channel={channel} close={vi.fn()} />)
  fireEvent.click(screen.getByText('Отменить'))
  await act(async () => {
    complete(
      Response.json({
        server_url: 'ws://localhost:7880',
        participant_token: 'test',
      }),
    )
    await blocked
  })
  expect(harness.room.connect).not.toHaveBeenCalled()
})

test('permission failure keeps the room connected and the microphone muted', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        server_url: 'ws://localhost:7880',
        participant_token: 'test',
      }),
    ),
  )
  harness.room.localParticipant.setMicrophoneEnabled.mockRejectedValueOnce(
    new DOMException('Denied', 'NotAllowedError'),
  )
  render(<VoiceRoom channel={channel} close={vi.fn()} />)
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toMatch(
      'Микрофон недоступен',
    ),
  )
  expect(screen.getByText('Подключено')).toBeDefined()
  expect(
    screen.getByRole('button', { name: 'Включить микрофон' }),
  ).toBeDefined()
})

test('sound control mutes existing and new tracks without enabling the microphone', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        server_url: 'ws://localhost:7880',
        participant_token: 'test',
      }),
    ),
  )
  render(<VoiceRoom channel={channel} close={vi.fn()} />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Выключить микрофон' }),
  )
  await waitFor(() => expect(harness.publication.mute).toHaveBeenCalledOnce())
  const attach = () => {
    const audio = document.createElement('audio')
    act(() =>
      harness.handlers.get('TrackSubscribed')?.({
        kind: 'audio',
        attach: () => audio,
        detach: () => [audio],
      }),
    )
    return audio
  }
  const first = attach()
  fireEvent.click(screen.getByTitle('Выключить звук комнаты'))
  const next = attach()
  expect(first.muted && next.muted).toBe(true)
  fireEvent.click(screen.getByTitle('Включить звук комнаты'))
  expect(first.muted || next.muted).toBe(false)
  expect(
    harness.room.localParticipant.setMicrophoneEnabled,
  ).toHaveBeenCalledExactlyOnceWith(true)
})

test('push-to-talk closes immediately when released during a pending unmute', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      server_url: 'ws://localhost:7880',
      participant_token: 'test',
    }),
  )
  const participant = harness.room.localParticipant
  let finish!: () => void
  participant.setMicrophoneEnabled.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    participant.isMicrophoneEnabled = true
  })
  render(
    <VoiceRoom
      channel={channel}
      close={vi.fn()}
      preferences={{ ...defaults, pushToTalk: true }}
    />,
  )
  await screen.findByText('Подключено')
  expect(participant.setMicrophoneEnabled).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { code: 'KeyV' })
  await waitFor(() =>
    expect(participant.setMicrophoneEnabled).toHaveBeenCalledOnce(),
  )
  fireEvent.keyUp(window, { code: 'KeyV' })
  expect(harness.track.mediaStreamTrack.enabled).toBe(false)
  finish()
  await waitFor(() => expect(harness.publication.mute).toHaveBeenCalledOnce())
  expect(participant.isMicrophoneEnabled).toBe(false)
})

test('deafen closes an open microphone and restores it only after sound returns', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      server_url: 'ws://localhost:7880',
      participant_token: 'test',
    }),
  )
  render(<VoiceRoom channel={channel} close={vi.fn()} />)
  await screen.findByTitle('Выключить микрофон')
  fireEvent.click(screen.getByTitle('Выключить звук комнаты'))
  expect(harness.track.mediaStreamTrack.enabled).toBe(false)
  await waitFor(() => expect(harness.publication.mute).toHaveBeenCalledOnce())
  expect(
    (screen.getByTitle('Включить микрофон') as HTMLButtonElement).disabled,
  ).toBe(true)
  fireEvent.click(screen.getByTitle('Включить звук комнаты'))
  await screen.findByTitle('Выключить микрофон')
  expect(
    harness.room.localParticipant.setMicrophoneEnabled,
  ).toHaveBeenCalledTimes(2)
})
