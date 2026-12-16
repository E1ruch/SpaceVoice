import { HugeiconsIcon } from '@hugeicons/react'
import { MicOff01Icon } from '@hugeicons/core-free-icons'
import { Avatar } from './Chat'
import type { User } from './api'
import './voice-room.css'

export type VoiceProfiles = ReadonlyMap<
  string,
  Pick<User, 'display_name' | 'avatar'>
>
export function withProfile(person: VoicePerson, profiles?: VoiceProfiles) {
  const account = profiles?.get(person.id)
  return account
    ? { ...person, name: account.display_name, avatar: account.avatar }
    : person
}

export type VoicePerson = {
  id: string
  name: string
  muted: boolean
  avatar?: string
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

export function VoiceRoster({
  people,
  profiles,
}: {
  people?: VoicePerson[]
  profiles?: VoiceProfiles
}) {
  if (!people?.length) return null
  return (
    <ul className="voice-roster" aria-label="Участники голосовой комнаты">
      {people
        .map((p) => withProfile(p, profiles))
        .map((person) => (
          <li key={person.id} data-speaking={person.speaking && !person.muted}>
            <Avatar name={person.name} avatar={person.avatar} />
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
