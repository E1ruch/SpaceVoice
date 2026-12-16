import { HugeiconsIcon } from '@hugeicons/react'
import { MicOff01Icon } from '@hugeicons/core-free-icons'
import { Avatar } from './Chat'
import './voice-room.css'

export type VoicePerson = {
  id: string
  name: string
  muted: boolean
  speaking?: boolean
}

export function VoiceWave() {
  return (
    <span className="voice-wave" role="img" aria-label="Говорит">
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  )
}

export function VoiceRoster({ people }: { people?: VoicePerson[] }) {
  if (!people?.length) return null
  return (
    <ul className="voice-roster" aria-label="Участники голосовой комнаты">
      {people.map((person) => (
        <li key={person.id} data-speaking={person.speaking && !person.muted}>
          <Avatar name={person.name} />
          <span title={person.name}>{person.name}</span>
          {person.muted ? (
            <span aria-label="Микрофон выключен">
              <HugeiconsIcon icon={MicOff01Icon} size={15} aria-hidden />
            </span>
          ) : (
            person.speaking && <VoiceWave />
          )}
        </li>
      ))}
    </ul>
  )
}
