import { useState } from 'react'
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
  live?: boolean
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
  onWatch,
  self,
  join,
}: {
  onWatch?: (id: string) => void
  self?: string
  join?: boolean
  people?: VoicePerson[]
  profiles?: VoiceProfiles
}) {
  const [expanded, setExpanded] = useState<string>()
  if (!people?.length) return null
  return (
    <ul className="voice-roster" aria-label="Участники голосовой комнаты">
      {people
        .map((p) => withProfile(p, profiles))
        .map((person) => (
          <li key={person.id} data-speaking={person.speaking && !person.muted}>
            {person.live && onWatch ? (
              <button
                className="livePerson"
                aria-expanded={expanded === person.id}
                onClick={() =>
                  setExpanded(expanded === person.id ? undefined : person.id)
                }
              >
                <Avatar name={person.name} avatar={person.avatar} />
                <span title={person.name}>{person.name}</span>
                <b>В ЭФИРЕ</b>
              </button>
            ) : (
              <>
                <Avatar name={person.name} avatar={person.avatar} />
                <span title={person.name}>{person.name}</span>
              </>
            )}
            {person.muted ? (
              <span aria-label="Микрофон выключен">
                <HugeiconsIcon icon={MicOff01Icon} size={15} aria-hidden />
              </span>
            ) : (
              person.speaking && <VoiceWave />
            )}
            {person.live && onWatch && expanded === person.id && (
              <button
                className="watchAction"
                onClick={() => {
                  setExpanded(undefined)
                  onWatch(person.id)
                }}
              >
                {self === person.id
                  ? 'Предпросмотр'
                  : join
                    ? 'Войти и смотреть'
                    : 'Смотреть трансляцию'}
              </button>
            )}
          </li>
        ))}
    </ul>
  )
}
