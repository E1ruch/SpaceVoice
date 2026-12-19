import { Brand } from './Brand'
import { useRef } from 'react'
import { DeployButton } from './components/DeployButton'

export function DeployPreview() {
  const progress = useRef<HTMLDivElement>(null)

  function preview() {
    return progress.current!.animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: 1600, easing: 'ease-in-out', fill: 'forwards' },
    ).finished
  }

  return (
    <div lang="en" className="center">
      <section className="panel flex flex-col items-center gap-6">
        <h1 className="text-xl font-semibold">
          <Brand />
        </h1>
        <DeployButton deploy={preview} />
        <div
          aria-hidden
          className="h-0.5 w-full overflow-hidden rounded-full bg-white/10 motion-reduce:invisible"
        >
          <div
            ref={progress}
            className="h-full origin-left bg-white"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
        <span className="hint">Local preview only</span>
      </section>
    </div>
  )
}
