// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Room } from 'livekit-client'
import { useScreenShare } from './ScreenShare'

function setup() {
  const track = () =>
    Object.assign(new EventTarget(), { stop: vi.fn(), readyState: 'live' })
  const video = track(),
    audio = track()
  const stream = {
    getTracks: () => [video, audio],
    getVideoTracks: () => [video],
    getAudioTracks: () => [audio],
  }
  const capture = vi.fn(async () => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: capture } })
  const participant = {
    publishTrack: vi.fn(async () => {}),
    unpublishTrack: vi.fn(async () => {}),
  }
  const room = { localParticipant: participant } as unknown as Room
  const { result } = renderHook(() => useScreenShare())
  const start = () => result.current.start(room)
  return { start, result, video, audio, participant }
}
afterEach(() => {
  vi.unstubAllGlobals()
})

test('an abandoned picker releases both tracks without publishing', async () => {
  const { start, result, video, audio, participant } = setup()
  await act(async () => {
    start()
    result.current.stop()
  })
  expect(video.stop).toHaveBeenCalledOnce()
  expect(audio.stop).toHaveBeenCalledOnce()
  expect(participant.publishTrack).not.toHaveBeenCalled()
  expect(result.current.state).toBe('idle')
})

test('failure to publish audio also stops video', async () => {
  const { start, result, video, audio, participant } = setup()
  participant.publishTrack
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error())
  await act(start)
  expect(result.current.state).toBe('idle')
  expect(result.current.notice).toContain('Не удалось')
  expect(video.stop).toHaveBeenCalledOnce()
  expect(audio.stop).toHaveBeenCalledOnce()
  expect(participant.unpublishTrack).toHaveBeenCalledWith(video)
})
