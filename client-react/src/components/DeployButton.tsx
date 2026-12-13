import { GlassActionButton } from '@/components/liquid-glass'

export function DeployButton({ deploy }: { deploy: () => Promise<unknown> }) {
  return (
    <GlassActionButton
      size="lg"
      material="tinted"
      className="bg-white text-neutral-950"
      pendingLabel="Deploying…"
      successLabel="Deployed"
      errorLabel="Retry"
      onAction={deploy}
    >
      Deploy
    </GlassActionButton>
  )
}
