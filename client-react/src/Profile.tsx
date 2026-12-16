import { useEffect, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  AudioWaveformIcon,
  Cancel01Icon,
  HeadphonesIcon,
  Logout01Icon,
  PaintBoardIcon,
  Mic01Icon,
  MusicNote01Icon,
  Settings02Icon,
  UserCircleIcon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { api, ApiError, explain, type User } from './api'
import { GlassAccordionBasic } from './components/glass-accordion-basic'
import { GlassTabsBasic } from './components/glass-tabs-basic'
import { MicrophonePath } from './microphone'
import { ProfileEditor } from './ProfileEditor'
import { Avatar } from './Chat'
import {
  capture,
  talkKeyLabel,
  validTalkKey,
  suppressNoise,
  rnnoiseEnabled,
  defaults,
  type VoicePreferences,
  type useVoicePreferences,
} from './voicePreferences'
import './profile.css'

const modes = [
  [
    'isolation',
    'Изоляция голоса',
    'Снижает шум и эхо, выравнивает громкость.',
    AudioWaveformIcon,
  ],
  [
    'studio',
    'Студия',
    'Передаёт звук без фильтров и усиления.',
    MusicNote01Icon,
  ],
  [
    'custom',
    'Свой режим',
    'Выберите, как обрабатывать звук микрофона.',
    Settings02Icon,
  ],
] as const
const switches = [
  ['noiseSuppression', 'Шумоподавление'],
  ['echoCancellation', 'Подавление эха'],
  ['autoGainControl', 'Автоусиление'],
] as const

function icon(shape: typeof Mic01Icon, size = 19) {
  return (
    <HugeiconsIcon icon={shape} size={size} strokeWidth={1.8} aria-hidden />
  )
}

function MicCheck({
  values,
  glass,
  refresh,
  needsPermission,
}: {
  values: VoicePreferences
  glass: boolean
  refresh: () => void
  needsPermission: boolean
}) {
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const meter = useRef<HTMLDivElement>(null)
  const volume = useRef(values.micVolume)
  useEffect(() => {
    volume.current = values.micVolume
  }, [values.micVolume])
  useEffect(() => {
    if (!running) return
    let disposed = false
    let stream: MediaStream | undefined
    let context: AudioContext | undefined
    let path: MicrophonePath | undefined
    let frame = 0
    function fail() {
      if (disposed) return
      setError(
        'Не удалось подключить микрофон. Проверьте устройство и разрешение браузера.',
      )
      setRunning(false)
    }
    async function start() {
      setNotice('')
      context = new AudioContext({ sampleRate: 48000 })
      await context.resume()
      if (disposed) return
      const input = await navigator.mediaDevices.getUserMedia({
        audio: capture(values),
      })
      if (disposed) {
        input.getTracks().forEach((t) => t.stop())
        return
      }
      stream = input
      refresh()
      input.getAudioTracks()[0].onended = fail
      const analyser = context.createAnalyser()
      analyser.fftSize = 4096
      path = new MicrophonePath(context, input.getAudioTracks()[0], setNotice)
      await path.filter(rnnoiseEnabled(values))
      if (disposed) return
      path.gain.connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      let peak = 0
      let last = performance.now()
      function draw() {
        analyser.getFloatTimeDomainData(samples)
        let total = 0
        for (const sample of samples) total += sample * sample
        const level = (Math.sqrt(total / samples.length) * volume.current) / 100
        const percent = Math.max(0, Math.min(100, 100 + 32 * Math.log10(level)))
        // Fast attack and a slower release keep brief sounds visible.
        const now = performance.now()
        peak = Math.max(percent, peak - (now - last) * 0.12)
        last = now
        if (meter.current) meter.current.style.width = peak + '%'
        frame = requestAnimationFrame(draw)
      }
      draw()
    }
    void start().catch(fail)
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      path?.destroy()
      stream?.getTracks().forEach((t) => t.stop())
      void context?.close()
      if (meter.current) meter.current.style.width = '0%'
    }
  }, [
    running,
    values.input,
    values.mode,
    values.echoCancellation,
    values.denoiser,
    values.noiseSuppression,
    values.autoGainControl,
  ])
  const toggle = () => {
    setError('')
    setRunning(!running)
  }
  const title = running ? 'Остановить проверку' : 'Проверить микрофон'
  return (
    <>
      <div className="micCheck">
        {glass ? (
          <GlassButton
            material="tinted"
            onClick={toggle}
            className="bg-[#1677ed] text-white"
            size="md"
          >
            {title}
          </GlassButton>
        ) : (
          <button className="micTestButton" onClick={toggle}>
            {title}
          </button>
        )}
        <div className="micMeter" aria-hidden>
          <div ref={meter} />
        </div>
      </div>
      <p className="profileHint">
        {running
          ? 'Говорите в микрофон, чтобы увидеть уровень сигнала.'
          : needsPermission
            ? 'Запустите проверку, чтобы разрешить доступ к микрофонам.'
            : 'Проверка не включает микрофон в комнате. Звук не записывается.'}
      </p>
      {running && notice && <div role="alert">{notice}</div>}
      {error && <div role="alert">{error}</div>}
    </>
  )
}

type Props = {
  user: User
  initialVoice?: boolean
  toggleGlass: () => void
  glassReason: string
  profileSaved: (user: User) => void
  glass: boolean
  preferences: ReturnType<typeof useVoicePreferences>
  close: () => void
  endSession: () => void
}

export function Profile({
  user,
  profileSaved,
  initialVoice = false,
  toggleGlass,
  glassReason,
  glass,
  preferences,
  close,
  endSession,
}: Props) {
  const [voice, setVoice] = useState(initialVoice)
  const [saving, setSaving] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { values, change, temporary } = preferences
  function refresh() {
    void navigator.mediaDevices
      ?.enumerateDevices?.()
      .then(setDevices)
      .catch(() => setError('Не удалось получить список устройств.'))
  }
  useEffect(() => {
    modal.current?.showModal()
    refresh()
    const media = navigator.mediaDevices
    media?.addEventListener('devicechange', refresh)
    return () => media?.removeEventListener('devicechange', refresh)
  }, [])
  async function logout() {
    setBusy(true)
    try {
      await api('auth/logout', {})
      endSession()
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_session') endSession()
      else {
        setError(explain(e))
        setBusy(false)
      }
    }
  }
  function device(input: boolean) {
    const kind = input ? 'audioinput' : 'audiooutput'
    const key = input ? 'input' : 'output'
    const level = input ? 'micVolume' : 'playback'
    const label = input ? 'Микрофон' : 'Динамик'
    const levelLabel = input ? 'Громкость микрофона' : 'Громкость динамика'
    const list = devices.filter((d) => d.kind === kind && d.deviceId)
    const supported = input || 'setSinkId' in HTMLMediaElement.prototype
    const options = [
      {
        value: 'default',
        label:
          list.find((d) => d.deviceId === 'default')?.label || 'По умолчанию',
      },
      ...list
        .filter((d) => d.deviceId !== 'default')
        .map((d, i) => ({
          value: d.deviceId,
          label: d.label || label + ' ' + (i + 1),
        })),
    ]
    const value = options.some((o) => o.value === values[key])
      ? values[key]
      : 'default'
    const set = (id: string | null) => {
      if (id) change({ [key]: id })
    }
    const setLevel = (n: number) => change({ [level]: n })
    return (
      <div className="profileDevice">
        {glass ? (
          <GlassSelect
            className="deviceSelect"
            label={
              <span className="deviceHeading">
                {icon(input ? Mic01Icon : HeadphonesIcon, 17)}
                {label}
              </span>
            }
            value={value}
            onValueChange={set}
            options={options}
            disabled={!supported || options.length === 1}
          />
        ) : (
          <label>
            {label}
            <select
              value={value}
              disabled={!supported || options.length === 1}
              onChange={(e) => set(e.target.value)}
            >
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="deviceLevel">
          <span className="levelValue">{values[level]}%</span>
          {glass ? (
            <RangeSlider
              size="sm"
              label={levelLabel}
              value={values[level]}
              onChange={setLevel}
              startIcon="none"
              endIcon="none"
              showValue={false}
              theme="dark"
            />
          ) : (
            <label>
              {levelLabel}
              <input
                type="range"
                min="0"
                max="100"
                value={values[level]}
                onChange={(e) => setLevel(e.target.valueAsNumber)}
              />
            </label>
          )}
        </div>
        {!supported && (
          <p className="profileHint">Вывод звука выбирается в системе.</p>
        )}
      </div>
    )
  }
  return (
    <dialog
      ref={modal}
      aria-label="Профиль"
      className="profileDialog"
      onCancel={(e) => {
        if (saving || busy) e.preventDefault()
      }}
      onClose={close}
    >
      <div className="profileLayout">
        <div className="profileSide">
          <div className="profileAccount">
            <Avatar name={user.display_name} avatar={user.avatar} />
            <div>
              <b title={user.display_name}>{user.display_name}</b>
              <span title={user.email}>{user.email}</span>
            </div>
          </div>
          <GlassAccordionBasic
            glass={glass}
            initialSection={initialVoice ? 'voice' : 'settings'}
            sections={[
              {
                value: 'settings',
                title: 'Настройки',
                hint: '',
                icon: icon(Settings02Icon),
                content: (
                  <div className="profileLinks">
                    <button
                      aria-current={!voice ? 'page' : undefined}
                      onClick={() => setVoice(false)}
                    >
                      {icon(UserCircleIcon)}Мой профиль
                    </button>
                  </div>
                ),
              },
              {
                value: 'voice',
                title: 'Голос и видео',
                hint: '',
                icon: icon(AudioWaveformIcon),
                content: (
                  <div className="profileLinks">
                    <button
                      aria-current={voice ? 'page' : undefined}
                      onClick={() => setVoice(true)}
                    >
                      {icon(Mic01Icon)}Голос
                    </button>
                  </div>
                ),
              },
              {
                value: 'appearance',
                title: 'Оформление',
                hint: '',
                icon: icon(PaintBoardIcon),
                content: (
                  <div className="profileGlass">
                    {glass ? (
                      <Switch
                        label="Стекло"
                        labelSide="left"
                        theme="dark"
                        size="sm"
                        checked={glass}
                        onChange={toggleGlass}
                      />
                    ) : (
                      <label>
                        Стекло
                        <input
                          type="checkbox"
                          role="switch"
                          checked={glass}
                          disabled={!!glassReason}
                          onChange={toggleGlass}
                        />
                      </label>
                    )}
                    <p className="profileHint">
                      {glassReason ||
                        'Прозрачность и блики на элементах интерфейса.'}
                    </p>
                  </div>
                ),
              },
            ]}
          />
          <button
            className="profileExit"
            onClick={logout}
            disabled={busy || saving}
          >
            {icon(Logout01Icon)}Выйти
          </button>
        </div>
        <div className="profileContent">
          <div className="profileBar">
            <h2>{voice ? 'Голос' : 'Мой профиль'}</h2>
            {voice && (
              <button className="profileReset" onClick={() => change(defaults)}>
                Сбросить настройки
              </button>
            )}
            <button
              className="tool"
              aria-label="Закрыть"
              disabled={saving || busy}
              onClick={close}
            >
              {icon(Cancel01Icon, 22)}
            </button>
          </div>
          {error && <div role="alert">{error}</div>}
          <div className="profileScroll" hidden={voice}>
            <ProfileEditor
              user={user}
              glass={glass}
              saving={saving}
              setSaving={setSaving}
              profileSaved={profileSaved}
              endSession={endSession}
            />
          </div>
          {voice && (
            <div className="profileScroll">
              <div className="profileBody">
                <div className="profileDevices">
                  {device(true)}
                  {device(false)}
                </div>
                <MicCheck
                  values={values}
                  glass={glass}
                  refresh={refresh}
                  needsPermission={
                    !devices.some((d) => d.kind === 'audioinput' && d.deviceId)
                  }
                />
                <TalkSettings glass={glass} preferences={preferences} />
                <fieldset className="profileModes">
                  <legend>Обработка голоса</legend>
                  {modes.map(([id, title, description, shape]) => (
                    <label key={id}>
                      <input
                        type="radio"
                        name="mode"
                        value={id}
                        checked={values.mode === id}
                        onChange={() => change({ mode: id })}
                      />
                      {icon(shape, 22)}
                      <b>{title}</b>
                      <span>{description}</span>
                    </label>
                  ))}
                </fieldset>
                {values.mode === 'custom' && (
                  <div className="profileSwitches">
                    {switches.map(([key, label]) =>
                      glass ? (
                        <Switch
                          key={key}
                          label={label}
                          size="sm"
                          theme="dark"
                          checked={values[key]}
                          onChange={(v) => change({ [key]: v })}
                        />
                      ) : (
                        <label key={key}>
                          <input
                            type="checkbox"
                            checked={values[key]}
                            onChange={(e) =>
                              change({ [key]: e.target.checked })
                            }
                          />
                          {label}
                        </label>
                      ),
                    )}
                  </div>
                )}
                {suppressNoise(values) && (
                  <div className="noiseSelector">
                    <div>
                      <b>Фильтр шума</b>
                      <p className="profileHint">
                        {values.denoiser === 'rnnoise'
                          ? 'Нейросеть обрабатывает голос на этом устройстве.'
                          : 'Встроенное шумоподавление браузера.'}
                      </p>
                    </div>
                    <GlassTabsBasic
                      label="Фильтр шума"
                      name="denoiser"
                      glass={glass}
                      disabled={false}
                      options={
                        [
                          { value: 'browser', label: 'Браузер' },
                          { value: 'rnnoise', label: 'RNNoise' },
                        ] as const
                      }
                      value={values.denoiser}
                      onValueChange={(denoiser) => change({ denoiser })}
                    />
                  </div>
                )}
                <p className="profileHint">
                  {temporary
                    ? 'Хранилище недоступно. Настройки действуют до перезагрузки.'
                    : 'Настройки сохраняются автоматически в этом браузере.'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}

function TalkSettings({
  glass,
  preferences,
}: Pick<Props, 'glass' | 'preferences'>) {
  const { values, change } = preferences
  const [recording, setRecording] = useState(false)
  const label = 'Нажми и говори'
  const toggle = (pushToTalk: boolean) => change({ pushToTalk })
  return (
    <section className="talkSettings">
      <div className="talkRow">
        {glass ? (
          <Switch
            label={label}
            description="Удерживайте клавишу или кнопку микрофона, чтобы говорить."
            size="sm"
            theme="dark"
            checked={values.pushToTalk}
            onChange={toggle}
          />
        ) : (
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={values.pushToTalk}
              onChange={(e) => toggle(e.target.checked)}
            />{' '}
            {label}
          </label>
        )}
      </div>
      {values.pushToTalk && (
        <div className="talkRow">
          <div>
            <b>Клавиша передачи</b>
            <p className="profileHint">
              {recording
                ? 'Буква, цифра, пробел или Ё. Esc — отмена.'
                : 'Работает в активной вкладке вне полей ввода.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Назначить клавишу"
            aria-pressed={recording}
            onClick={(e) => {
              e.currentTarget.focus()
              setRecording(true)
            }}
            onBlur={() => setRecording(false)}
            onKeyDown={(e) => {
              if (!recording || e.key === 'Tab') return
              e.preventDefault()
              e.stopPropagation()
              if (e.key === 'Escape') setRecording(false)
              else if (
                !e.repeat &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                validTalkKey(e.code)
              ) {
                change({ talkKey: e.code })
                setRecording(false)
              }
            }}
          >
            {recording ? 'Нажмите клавишу' : talkKeyLabel(values.talkKey)}
          </button>
        </div>
      )}
    </section>
  )
}
