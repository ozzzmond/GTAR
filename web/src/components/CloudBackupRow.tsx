import React from 'react'
import { ChevronRight, CloudUpload } from 'lucide-react'
import { launcherButton, launcherIcon, launcherRow, launcherSwitch } from './advancedToolsRow'
import { setCloudBackupEnabled, useCloudBackupEnabled } from '../utils/cloudBackupSettings'
import type { CloudStatus } from '../utils/cloudStorage/adapter'

const SUMMARY = 'Back up your library to the cloud'

const amber = 'bg-amber-400/15 text-amber-400 border-amber-400/30'
const red = 'bg-rose-500/15 text-rose-400 border-rose-500/30'
const green = 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
const grey = 'bg-app-surface text-app-muted border-app-border'

type View = 'off' | 'checking' | CloudStatus['state']

/** Every pill carries text; colour is never the only signal. */
const PILLS: Record<View, [label: string, tone: string]> = {
  off: ['Off', grey],
  checking: ['Checking', amber],
  DISABLED: ['Not set up', grey],
  READY: ['Ready', green],
  UNAVAILABLE: ['Offline', red],
}

/**
 * #689 foundation: Cloud Backup row in Advanced Tools. Off by default. The gateway adapter is only
 * imported after the switch is on, and the one status request runs only then.
 * Rendered by Header only when the build gate allows it (never in the GTAR1 Demo build).
 */
export const CloudBackupRow: React.FC<{ rowClass: string; onOpenDialog?: () => void }> = ({ rowClass, onOpenDialog }) => {
  const enabled = useCloudBackupEnabled()
  const [status, setStatus] = React.useState<CloudStatus['state'] | 'checking'>('checking')

  React.useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void import('../utils/cloudStorage/gatewayAdapter')
      .then(({ createGatewayAdapter }) => createGatewayAdapter().status())
      .then(result => { if (!cancelled) setStatus(result.state) })
      .catch(() => { if (!cancelled) setStatus('UNAVAILABLE') })
    return () => { cancelled = true }
  }, [enabled])

  const view: View = enabled ? status : 'off'

  return (
    <div data-testid="cloud-backup-row" className="mb-2 last:mb-0">
      <div className={`${launcherRow(rowClass)} justify-between`}>
        <button
          type="button"
          data-testid="cloud-backup-expand"
          aria-haspopup="dialog"
          onClick={onOpenDialog}
          className={launcherButton}
        >
          <CloudUpload className={launcherIcon} aria-hidden="true" />
          <div className="flex flex-1 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>Cloud Backup</span>
            <span data-testid="cloud-backup-pill" className={`shrink-0 whitespace-nowrap text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${PILLS[view][1]}`}>
              {PILLS[view][0]}
            </span>
          </div>
          <span className="sr-only">{SUMMARY}</span>
          <ChevronRight className="w-3.5 h-3.5 text-app-muted shrink-0" aria-hidden="true" />
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Cloud Backup"
          data-testid="settings-cloud-backup"
          onClick={() => { if (!enabled) setStatus('checking'); setCloudBackupEnabled(!enabled) }}
          className={`${launcherSwitch} rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-app-accent`}
        >
          <span className={`block w-11 h-6 rounded-full transition-colors motion-reduce:transition-none relative p-0.5 border ${enabled ? 'bg-app-action border-app-action' : 'bg-app-button border-app-border'}`}>
            <span className={`block w-5 h-5 rounded-full bg-white transition-transform motion-reduce:transition-none ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
          </span>
        </button>
      </div>
    </div>
  )
}

/**
 * #716 GTAR1 Demo: cosmetic row only. The Demo has no cloud backend, ever. The switch is disabled
 * and stays off; nothing here reads settings, imports cloud code or makes a request.
 */
export const CloudBackupPlaceholderRow: React.FC<{ rowClass: string }> = ({ rowClass }) => (
  <div data-testid="cloud-backup-row" className="mb-2 last:mb-0">
    <div className={`${launcherRow(rowClass)} justify-between`}>
      <div className={launcherButton.replace('cursor-pointer', 'cursor-default')}>
        <CloudUpload className={launcherIcon} aria-hidden="true" />
        <div className="flex flex-1 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>Cloud Backup</span>
          <span data-testid="cloud-backup-pill" className={`shrink-0 whitespace-nowrap text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${grey}`}>
            Not set up
          </span>
        </div>
        <span className="sr-only">Not available in the demo</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={false}
        aria-label="Cloud Backup (not available in the demo)"
        data-testid="settings-cloud-backup"
        disabled
        className={`${launcherSwitch.replace('cursor-pointer', 'cursor-not-allowed')} rounded-full opacity-50`}
      >
        <span className="block w-11 h-6 rounded-full relative p-0.5 border bg-app-button border-app-border">
          <span className="block w-5 h-5 rounded-full bg-white translate-x-0" />
        </span>
      </button>
    </div>
  </div>
)
