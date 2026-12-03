import React, { Suspense, useEffect, useState } from 'react'
import { CloudUpload, Copy, Eye, EyeOff, RotateCcw } from 'lucide-react'
import { AppModal, AppModalSection } from './AppModal'
import { outlinedButton, primaryButton, secondaryButton, tone } from './backupCenterUi'
import {
  forgetRecoveryCode, readRecoveryCode, saveRecoveryCode, setCloudBackupEnabled, useCloudBackupEnabled,
} from '../utils/cloudBackupSettings'
import { openBackupCenterWithRestore } from '../utils/backupCenter'
import { readPersistedLibrary } from '../utils/syncJournal'
import { buildVerifiedBackup, parseBackupJson } from '../utils/jsonBackup'
import { GTAR_APP_VERSION, GTAR_DEV_VERSION, type ActiveSongState } from '../types/gtar'
import { isDevEnv } from '../utils/env'
import type { CloudBackupEntry, CloudStatus } from '../utils/cloudStorage/adapter'

// #690 setlist sharing lives in this dialog, so it too loads only with the switch on.
const CloudSetlistSharing = React.lazy(() => import('./CloudSetlistSharing'))

/** Cloud code (adapter + encryption) loads only after the switch is on, never at app start. */
const loadCloud = async () => {
  const [{ createGatewayAdapter }, vault] = await Promise.all([
    import('../utils/cloudStorage/gatewayAdapter'),
    import('../utils/cloudStorage/vault'),
  ])
  return { adapter: createGatewayAdapter(), ...vault }
}

const kb = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const when = (iso: string) => { try { return new Date(iso).toLocaleString() } catch { return iso } }

const ERRORS: Record<string, string> = {
  DISABLED: 'Cloud Backup is not set up on this server yet.',
  NETWORK: 'Could not reach the cloud. Check your connection and try again.',
  DENIED: 'The cloud refused this request from this address.',
  TOO_LARGE_OR_EMPTY: 'This backup is too large for Cloud Backup (25 MB). Use Backup & Restore to save a file instead.',
  INTEGRITY_CHECK_FAILED: 'This backup could not be opened with this recovery code, or it was damaged. Nothing was changed.',
  UNKNOWN_FORMAT: 'This backup was made by a newer GTAR version or is damaged. Nothing was changed.',
  NO_LIBRARY: 'Could not read the library saved on this device. Nothing was uploaded.',
  INVALID_RECOVERY_CODE: 'That is not a valid recovery code. It has 32 letters and numbers.',
}
const message = (error: unknown) => {
  const code = error instanceof Error ? ((error as { code?: string }).code ?? error.message) : String(error)
  return ERRORS[code] ?? `Cloud Backup failed (${code}).`
}

type Feedback = { type: 'success' | 'error' | 'info'; text: string } | null

interface CloudBackupDialogProps {
  onClose: () => void
  returnFocusRef?: React.RefObject<HTMLElement | null>
}

/**
 * #689 Cloud Backup dialog (Advanced Tools). Backup Now uploads an encrypted full backup straight
 * to the cloud: no file is saved on this device. Restore hands the decrypted backup to the existing
 * Backup & Restore preview, which does the Merge/Replace choice, safety snapshot and verification.
 */
const CloudBackupDialog: React.FC<CloudBackupDialogProps> = ({ onClose, returnFocusRef }) => {
  const enabled = useCloudBackupEnabled()
  const [status, setStatus] = useState<CloudStatus['state'] | 'checking'>('checking')
  // Shown under "Offline" so a failed check can be diagnosed without DevTools.
  const [statusDetail, setStatusDetail] = useState<string | null>(null)
  const [statusTick, setStatusTick] = useState(0)
  const [code, setCode] = useState<string | null>(() => readRecoveryCode())
  const [newCode, setNewCode] = useState<string | null>(null)
  const [newCodeSaved, setNewCodeSaved] = useState(false)
  const [typedCode, setTypedCode] = useState('')
  const [showCode, setShowCode] = useState(false)
  const [confirmForget, setConfirmForget] = useState(false)
  const [backups, setBackups] = useState<CloudBackupEntry[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [listTick, setListTick] = useState(0)

  // One status request when the dialog opens with the switch on; nothing while off.
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void loadCloud()
      .then(cloud => cloud.adapter.status())
      .then(result => {
        if (cancelled) return
        setStatus(result.state)
        setStatusDetail(result.state === 'UNAVAILABLE' ? result.reason : null)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setStatus('UNAVAILABLE')
        setStatusDetail(`LOAD:${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`.slice(0, 160))
      })
    return () => { cancelled = true }
  }, [enabled, statusTick])

  // The backup list is read when the service is ready and a code is set, and again after a backup.
  useEffect(() => {
    if (!enabled || status !== 'READY' || !code) return
    let cancelled = false
    void loadCloud()
      .then(async cloud => cloud.adapter.list((await cloud.deriveVault(code)).id))
      .then(list => { if (!cancelled) setBackups(list) })
      .catch(error => { if (!cancelled) setFeedback({ type: 'error', text: message(error) }) })
    return () => { cancelled = true }
  }, [enabled, status, code, listTick])

  const run = async (label: string, task: () => Promise<void>) => {
    if (busy) return
    setBusy(label)
    setFeedback(null)
    try { await task() } catch (error) { setFeedback({ type: 'error', text: message(error) }) } finally { setBusy(null) }
  }

  const handleCreateCode = () => run('code', async () => {
    const { generateRecoveryCode } = await loadCloud()
    setNewCode(generateRecoveryCode())
    setNewCodeSaved(false)
  })

  const keepCode = (value: string) => {
    if (!saveRecoveryCode(value)) { setFeedback({ type: 'error', text: 'Could not save the recovery code on this device.' }); return }
    setCode(value)
    setNewCode(null)
    setTypedCode('')
    setBackups(null)
  }

  const handleUseTypedCode = () => run('code', async () => {
    const { normalizeRecoveryCode, formatRecoveryCode } = await loadCloud()
    const normalized = normalizeRecoveryCode(typedCode)
    if (!normalized) throw new Error('INVALID_RECOVERY_CODE')
    keepCode(formatRecoveryCode(normalized))
  })

  const handleBackupNow = () => run('backup', async () => {
    if (!code) return
    const library = readPersistedLibrary()
    if (!library) throw new Error('NO_LIBRARY')
    const backup = buildVerifiedBackup(library.songs as ActiveSongState[], library.setlists, isDevEnv ? GTAR_DEV_VERSION : GTAR_APP_VERSION, library.folders, library.tagColors)
    const cloud = await loadCloud()
    const vault = await cloud.deriveVault(code)
    const sealed = await cloud.encryptBackup(vault, backup.json)
    // The sealed bytes are checked before upload: they must open again to the exact verified backup.
    if (await cloud.decryptBackup(vault, sealed) !== backup.json) throw new Error('INTEGRITY_CHECK_FAILED')
    await cloud.adapter.upload(vault.id, sealed)
    const c = backup.counts
    setFeedback({ type: 'success', text: `Backed up to the cloud: ${c.songs} songs, ${c.setlists} setlists, ${c.trash} in trash (${kb(sealed.byteLength)}). No file was saved on this device.` })
    setListTick(tick => tick + 1)
  })

  const handleRestore = (entry: CloudBackupEntry) => run(`restore:${entry.id}`, async () => {
    if (!code) return
    const cloud = await loadCloud()
    const vault = await cloud.deriveVault(code)
    const data = await cloud.adapter.download(vault.id, entry.id)
    if (!data) throw new Error('NOT_FOUND')
    const json = await cloud.decryptBackup(vault, data)
    // Same validation as a backup file; the Backup & Restore preview checks it again before anything changes.
    const parsed = parseBackupJson(json, { mode: 'replace' })
    if (!parsed.isValid) throw new Error(parsed.error || 'INVALID_BACKUP')
    openBackupCenterWithRestore({ text: json, sourceLabel: `Cloud backup (${when(entry.createdAt)})` })
    onClose()
  })

  const handleForget = () => {
    forgetRecoveryCode()
    setCode(null)
    setBackups(null)
    setConfirmForget(false)
    setShowCode(false)
    setFeedback({ type: 'info', text: 'Recovery code removed from this device. Your cloud backups are kept; enter the code again to use them.' })
  }

  const statusText = !enabled ? 'Off' : status === 'checking' ? 'Checking…' : status === 'READY' ? 'Ready' : status === 'DISABLED' ? 'Not set up on this server' : 'Offline'
  const ready = enabled && status === 'READY'
  const sharing = (
    <Suspense fallback={<p className="text-xs text-app-muted">Loading sharing…</p>}>
      <CloudSetlistSharing code={code} onClose={onClose} />
    </Suspense>
  )

  return (
    <AppModal
      onClose={onClose}
      title="Cloud Backup"
      titleId="cloud-backup-modal-title"
      icon={<CloudUpload className="w-4 h-4" aria-hidden="true" />}
      panelId="cloud-backup-panel"
      testId="cloud-backup-panel"
      backdropTestId="cloud-backup-modal-backdrop"
      returnFocusRef={returnFocusRef}
    >
      <AppModalSection title="Status">
        <p role="status" aria-live="polite" data-testid="cloud-backup-status" className="text-sm text-app-heading">{statusText}</p>
        {!enabled && (
          <button type="button" data-testid="cloud-backup-turn-on" className={outlinedButton} onClick={() => setCloudBackupEnabled(true)}>Turn on</button>
        )}
        {enabled && status === 'UNAVAILABLE' && (
          <>
            {statusDetail && <p data-testid="cloud-backup-status-detail" className="text-[11px] font-mono text-app-muted break-all">{statusDetail}</p>}
            <button type="button" data-testid="cloud-backup-check-again" className={outlinedButton} onClick={() => { setStatus('checking'); setStatusDetail(null); setStatusTick(tick => tick + 1) }}>Check again</button>
          </>
        )}
        {enabled && status === 'DISABLED' && (
          <p className="text-xs text-app-muted">This GTAR server has no cloud storage yet. Your library stays on this device; use Backup &amp; Restore for a file.</p>
        )}
      </AppModalSection>

      {feedback && (
        <p role={feedback.type === 'error' ? 'alert' : 'status'} data-testid="cloud-backup-feedback" className={feedback.type === 'error' ? tone.error : feedback.type === 'success' ? tone.success : tone.info}>
          {feedback.text}
        </p>
      )}

      {ready && !code && (
        <AppModalSection title="Recovery code">
          {newCode ? (
            <div className="space-y-2">
              <p className="text-xs text-app-heading">Write this code down or keep it in a password manager. It is the only way to open your cloud backups on another device. GTAR cannot recover it.</p>
              <p data-testid="cloud-backup-new-code" className="font-mono text-sm font-bold text-app-heading break-all select-all p-2 rounded-lg border border-app-border bg-app-base">{newCode}</p>
              <button type="button" className={secondaryButton} onClick={() => { void navigator.clipboard?.writeText(newCode).catch(() => {}) }}>
                <Copy className="w-4 h-4" aria-hidden="true" /> Copy
              </button>
              <label className="flex items-center gap-2 text-xs text-app-heading min-h-11">
                <input type="checkbox" checked={newCodeSaved} onChange={event => setNewCodeSaved(event.target.checked)} />
                I saved this recovery code somewhere safe
              </label>
              <button type="button" data-testid="cloud-backup-keep-code" disabled={!newCodeSaved} className={primaryButton} onClick={() => keepCode(newCode)}>Use this code</button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-app-muted">Cloud Backup needs a recovery code. Create one, or enter the code you got on another device.</p>
              <button type="button" data-testid="cloud-backup-create-code" disabled={!!busy} className={primaryButton} onClick={() => { void handleCreateCode() }}>Create recovery code</button>
              <input
                type="text"
                data-testid="cloud-backup-code-input"
                aria-label="Recovery code"
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={typedCode}
                onChange={event => setTypedCode(event.target.value)}
                className="w-full min-h-11 bg-app-base border border-app-border rounded-xl px-3 py-1.5 text-sm font-mono text-app-heading"
              />
              <button type="button" data-testid="cloud-backup-use-code" disabled={!!busy || !typedCode.trim()} className={outlinedButton} onClick={() => { void handleUseTypedCode() }}>Use this code</button>
            </div>
          )}
        </AppModalSection>
      )}

      {ready && !code && sharing}

      {ready && code && (
        <>
          <AppModalSection title="Back up">
            <button type="button" data-testid="cloud-backup-now" disabled={!!busy} className={primaryButton} onClick={() => { void handleBackupNow() }}>
              <CloudUpload className="w-4 h-4" aria-hidden="true" /> {busy === 'backup' ? 'Backing up…' : 'Back up now'}
            </button>
            <p className="text-xs text-app-muted">Songs, setlists, folders, tags and settings, encrypted on this device before upload. The newest backup and a few older ones are kept.</p>
          </AppModalSection>

          <AppModalSection title="Restore">
            {backups === null ? (
              <p className="text-xs text-app-muted">Loading backups…</p>
            ) : backups.length === 0 ? (
              <p data-testid="cloud-backup-empty" className="text-xs text-app-muted">No cloud backups for this recovery code yet.</p>
            ) : (
              <ul data-testid="cloud-backup-list" className="space-y-2">
                {backups.map((entry, index) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 text-xs text-app-heading">
                    <span className="min-w-0">
                      <span className="block font-semibold">{when(entry.createdAt)}{index === 0 ? ' (newest)' : ''}</span>
                      <span className="block text-app-muted">{kb(entry.size)}</span>
                    </span>
                    <button type="button" data-testid="cloud-backup-restore" disabled={!!busy} className={secondaryButton} onClick={() => { void handleRestore(entry) }}>
                      <RotateCcw className="w-4 h-4" aria-hidden="true" /> {busy === `restore:${entry.id}` ? 'Opening…' : 'Restore…'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-app-muted">Restore opens a preview in Backup &amp; Restore. Nothing changes until you choose Merge or Replace there.</p>
          </AppModalSection>

          {sharing}

          <AppModalSection title="Recovery code">
            <div className="flex items-center gap-2">
              <p data-testid="cloud-backup-code" className="flex-1 min-w-0 font-mono text-xs text-app-heading break-all">{showCode ? code : '••••-••••-••••-••••-••••-••••-••••-••••'}</p>
              <button type="button" aria-label={showCode ? 'Hide recovery code' : 'Show recovery code'} className={secondaryButton} onClick={() => setShowCode(value => !value)}>
                {showCode ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
              </button>
            </div>
            {confirmForget ? (
              <button type="button" data-testid="cloud-backup-forget-confirm" className={outlinedButton} onClick={handleForget}>Confirm: remove the code from this device</button>
            ) : (
              <button type="button" data-testid="cloud-backup-forget" className={outlinedButton} onClick={() => setConfirmForget(true)}>Forget recovery code on this device</button>
            )}
          </AppModalSection>
        </>
      )}
    </AppModal>
  )
}

export default CloudBackupDialog
