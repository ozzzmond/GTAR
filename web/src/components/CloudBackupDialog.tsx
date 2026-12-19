import React, { Suspense, useEffect, useState } from 'react'
import { CircleHelp, CloudAlert, CloudCheck, CloudOff, CloudUpload, Copy, Eye, EyeOff, Fingerprint, Inbox, KeyRound, Pencil, RotateCcw, Share2 } from 'lucide-react'
import { AppModal, AppModalSection } from './AppModal'
import { outlinedButton, primaryButton, secondaryButton, tone } from './backupCenterUi'
import {
  forgetPasskeyHash, forgetRecoveryCode, pruneBackupNames, readBackupNames, replaceBackupNames, readPasskeyHash, saveBackupName, CLOUD_BACKUP_NAME_MAX, readRecoveryCode, savePasskeyHash, saveRecoveryCode, setCloudBackupEnabled, useCloudBackupEnabled,
} from '../utils/cloudBackupSettings'
import { openBackupCenterWithRestore } from '../utils/backupCenter'
import { readPersistedLibrary } from '../utils/syncJournal'
import { buildVerifiedBackup, parseBackupJson } from '../utils/jsonBackup'
import { GTAR_APP_VERSION, GTAR_DEV_VERSION, type ActiveSongState } from '../types/gtar'
import { isDevEnv } from '../utils/env'
import { checkCloudBackupStatus, readLocalSnapshot, readLocalToken, type CloudBackupCheckResult } from '../utils/cloudBackupStatus'
import { renameInCloud, syncNames } from '../utils/cloudStorage/backupNames'
import { LIBRARY_EXTERNAL_EVENT } from '../utils/libraryStore'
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

const loadPasskey = () => import('../utils/cloudStorage/passkey')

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
  PASSKEY_CANCELLED: 'Passkey cancelled. Nothing was changed. You can still use your recovery code.',
  PASSKEY_UNSUPPORTED: 'This browser or passkey provider cannot be used for passkey unlock. Use your recovery code.',
  PASSKEY_NO_PRF: 'This passkey provider does not support the secret GTAR needs (WebAuthn PRF). Use your recovery code.',
  PASSKEY_UNLOCK_FAILED: 'That passkey could not open a Cloud Backup. Use your recovery code.',
  PASSKEY_NOT_FOUND: 'No Cloud Backup passkey was found for the passkey you chose. Use your recovery code.',
  PASSKEY_FAILED: 'Passkey step failed. Nothing was changed. Use your recovery code.',
  INVALID_RECOVERY_CODE: 'That is not a valid recovery code. It has 32 letters and numbers.',
}
const message = (error: unknown) => {
  const code = error instanceof Error ? ((error as { code?: string }).code ?? error.message) : String(error)
  return ERRORS[code] ?? `Cloud Backup failed (${code}).`
}

const CHECK_TEXT: Record<CloudBackupCheckResult['state'], string> = {
  MATCHED: 'Matched: the data on this device is the same as the newest cloud backup.',
  DIFFERENT: 'Different: the data on this device is not the same as the newest cloud backup.',
  UNVERIFIED: 'Unverified: GTAR could not prove whether they match.',
  NO_BACKUP: 'No backup: there is no cloud backup for this recovery code yet.',
}
const CHECK_LOOK: Record<CloudBackupCheckResult['state'], { Icon: typeof CloudCheck; color: string }> = {
  MATCHED: { Icon: CloudCheck, color: 'text-emerald-400' },
  DIFFERENT: { Icon: CloudAlert, color: 'text-amber-400' },
  UNVERIFIED: { Icon: CircleHelp, color: 'text-slate-400' },
  NO_BACKUP: { Icon: CloudOff, color: 'text-sky-400' },
}
const PART_WORDS: Record<string, string> = { songs: 'songs', setlists: 'setlists', folders: 'folders and tag colors', settings: 'settings', history: 'performance history' }
const CHECK_REASONS: Record<string, string> = {
  PENDING_SAVE: 'A save on this device is not finished yet. Try again in a moment.',
  STALE_TAB: 'This tab is out of date because another tab changed your library. Reload GTAR, then check again.',
  LOCAL_READ_FAILED: 'Could not read all data on this device.',
  LOCAL_CHANGED: 'Your data changed while checking. Check again.',
  CLOUD_READ_FAILED: 'Could not read the cloud. Check your connection and try again.',
  CLOUD_CHANGED: 'The cloud backup changed while checking. Check again.',
  CLOUD_BACKUP_UNREADABLE: 'The newest cloud backup could not be opened with this recovery code.',
  CLOUD_BACKUP_INVALID: 'The newest cloud backup is not a valid GTAR backup.',
  NOT_COMPARABLE: 'The newest cloud backup is in an older format that cannot be compared safely.',
}

type Feedback = { type: 'success' | 'error' | 'info'; text: string } | null
type Tab = 'backup' | 'share' | 'received'
const TABS: Array<{ id: Tab; label: string; Icon: typeof CloudUpload }> = [
  { id: 'backup', label: 'Backup', Icon: CloudUpload },
  { id: 'share', label: 'Share', Icon: Share2 },
  { id: 'received', label: 'Received', Icon: Inbox },
]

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
  const [names, setNames] = useState<Record<string, string>>(() => readBackupNames())
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [listTick, setListTick] = useState(0)
  const [tab, setTab] = useState<Tab>('backup')
  const [showCodeSettings, setShowCodeSettings] = useState(false)
  const [passkeyHash, setPasskeyHash] = useState<string | null>(() => readPasskeyHash())
  const [checked, setChecked] = useState<{ result: CloudBackupCheckResult; code: string } | null>(null)
  const [localChanged, setLocalChanged] = useState(false)
  const [passkeyOffered] = useState(() => typeof window !== 'undefined' && !!navigator.credentials && typeof window.PublicKeyCredential === 'function')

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
      .then(async cloud => {
        const vault = await cloud.deriveVault(code)
        const list = await cloud.adapter.list(vault.id)
        const ids = list.map(entry => entry.id)
        const local = pruneBackupNames(ids)
        // #825 names are shared through the vault when the Worker supports it; otherwise they stay on this device.
        const synced = await syncNames(cloud.adapter, vault, { encrypt: cloud.encryptBackup, decrypt: cloud.decryptBackup }, local, ids)
        return { list, names: synced.names }
      })
      .then(({ list, names: shared }) => {
        if (cancelled) return
        setBackups(list)
        setNames(replaceBackupNames(shared))
      })
      .catch(error => { if (!cancelled) setFeedback({ type: 'error', text: message(error) }) })
    return () => { cancelled = true }
  }, [enabled, status, code, listTick])

  // #794 A result is only about the data, vault and newest cloud backup it saw; any change makes it stale.
  const check = checked && checked.code === code ? checked.result : null
  // A result without a compared backup id (early UNVERIFIED) says nothing about the cloud, so it is never judged by the listing.
  const cloudMoved = !!check && !!backups && (check.state === 'NO_BACKUP' ? backups.length > 0 : check.state !== 'UNVERIFIED' && backups[0]?.id !== check.latestId)
  const checkStale = !!check && (localChanged || cloudMoved)
  useEffect(() => {
    if (!check) return
    const recheck = () => { try { if (readLocalToken() !== check.token) setLocalChanged(true) } catch { setLocalChanged(true) } }
    // Another window's save arrives as the library's external-change event, a save in this window as its persisted event.
    const external = () => setLocalChanged(true)
    window.addEventListener('storage', recheck)
    window.addEventListener('focus', recheck)
    window.addEventListener('gtar-library-persisted', recheck)
    window.addEventListener(LIBRARY_EXTERNAL_EVENT, external)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      window.removeEventListener('storage', recheck); window.removeEventListener('focus', recheck)
      window.removeEventListener('gtar-library-persisted', recheck); window.removeEventListener(LIBRARY_EXTERNAL_EVENT, external)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [check])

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

  // #773 Unlock in a fresh browser: nothing is stored or changed unless the passkey opens a vault.
  const handlePasskeyUnlock = () => run('passkey', async () => {
    const [cloud, pk] = await Promise.all([loadCloud(), loadPasskey()])
    if (!cloud.adapter.passkeys) throw new pk.PasskeyError('PASSKEY_UNSUPPORTED')
    const { credentialId, prfOutput } = await pk.getPasskeyUnlock()
    const hash = await pk.credentialHash(credentialId)
    const wrapped = await cloud.adapter.passkeys.get(hash)
    if (!wrapped) throw new pk.PasskeyError('PASSKEY_NOT_FOUND')
    keepCode(await pk.unwrapRecoveryCode(wrapped, prfOutput, hash))
    setPasskeyHash(hash)
    savePasskeyHash(hash)
    setFeedback({ type: 'success', text: 'Unlocked with your passkey.' })
  })

  const handlePasskeySetup = () => run('passkey', async () => {
    if (!code) return
    const [cloud, pk] = await Promise.all([loadCloud(), loadPasskey()])
    if (!cloud.adapter.passkeys) throw new pk.PasskeyError('PASSKEY_UNSUPPORTED')
    const vault = await cloud.deriveVault(code)
    const { credentialId, prfOutput } = await pk.createPasskey()
    const hash = await pk.credentialHash(credentialId)
    await cloud.adapter.passkeys.put(hash, vault.id, await pk.wrapRecoveryCode(code, prfOutput, hash))
    setPasskeyHash(hash)
    savePasskeyHash(hash)
    setFeedback({ type: 'success', text: 'Passkey set up. In another browser with this passkey, choose Unlock with passkey. Keep your recovery code: it still opens everything if the passkey is lost.' })
  })

  const handlePasskeyRemove = () => run('passkey', async () => {
    if (!code || !passkeyHash) return
    const cloud = await loadCloud()
    await cloud.adapter.passkeys?.remove(passkeyHash, (await cloud.deriveVault(code)).id)
    forgetPasskeyHash()
    setPasskeyHash(null)
    setFeedback({ type: 'info', text: 'Passkey unlock removed. Your recovery code and cloud backups are unchanged.' })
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

  // #794 Read-only: lists, downloads and decrypts the newest backup in memory. Nothing is uploaded or changed.
  const handleCheckStatus = () => run('check', async () => {
    if (!code) return
    setChecked(null)
    setLocalChanged(false)
    const cloud = await loadCloud()
    const vault = await cloud.deriveVault(code)
    const result = await checkCloudBackupStatus({
      readLocal: readLocalSnapshot,
      // Keep the shown listing in step with what the check saw, so a stale cached listing cannot hide a fresh result.
      listBackups: async () => { const list = await cloud.adapter.list(vault.id); setBackups(list); return list },
      readBackup: async id => {
        const data = await cloud.adapter.download(vault.id, id)
        return data ? cloud.decryptBackup(vault, data) : null
      },
    })
    setChecked({ result, code })
  })

  const handleRename = async (id: string, text: string) => {
    // Saved on this device first, so the name shows at once and survives a failed cloud write.
    setNames(saveBackupName(id, text))
    if (!code || !backups) return
    try {
      const cloud = await loadCloud()
      const vault = await cloud.deriveVault(code)
      const result = await renameInCloud(cloud.adapter, vault, { encrypt: cloud.encryptBackup, decrypt: cloud.decryptBackup }, readBackupNames(), id, text, backups.map(entry => entry.id))
      setNames(replaceBackupNames(result.names))
      if (!result.shared) setFeedback({ type: 'info', text: `Name saved on this device only. The cloud could not store it, so other devices will not see it yet.${result.reason ? ` (Reason: ${result.reason})` : ''}` })
    } catch (error) {
      setFeedback({ type: 'info', text: `Name saved on this device only. The cloud could not store it, so other devices will not see it yet. (Reason: ${error instanceof Error ? error.message : 'UNKNOWN'})` })
    }
  }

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
    setShowCodeSettings(false)
    setFeedback({ type: 'info', text: 'Recovery code removed from this device. Your cloud backups are kept; enter the code again to use them.' })
  }

  const statusText = !enabled ? 'Off' : status === 'checking' ? 'Checking…' : status === 'READY' ? 'Ready' : status === 'DISABLED' ? 'Not set up on this server' : 'Offline'
  const ready = enabled && status === 'READY'
  const sharing = (view: 'share' | 'received') => (
    <Suspense fallback={<p className="text-xs text-app-muted">Loading…</p>}>
      <CloudSetlistSharing view={view} code={code} onClose={onClose} />
    </Suspense>
  )

  const codeSetup = (
    <AppModalSection title="Recovery code">
      {newCode ? (
        <div className="space-y-2">
          <p className="text-xs text-app-heading">Write this code down or keep it in a password manager. It is the only way to open your cloud backups on another device. GTAR cannot recover it.</p>
          <p data-testid="cloud-backup-new-code" className="font-mono text-sm font-bold text-app-heading break-all select-all p-2 rounded-xl border border-app-border bg-app-base">{newCode}</p>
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
          <p className="text-xs text-app-muted">Create a recovery code, or enter the one from your other device.</p>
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
            className="w-full min-h-11 bg-app-base border border-app-border rounded-xl px-3 py-2 text-sm font-mono text-app-heading"
          />
          <button type="button" data-testid="cloud-backup-use-code" disabled={!!busy || !typedCode.trim()} className={outlinedButton} onClick={() => { void handleUseTypedCode() }}>Use this code</button>
          {passkeyOffered && (
            <>
              <button type="button" data-testid="cloud-backup-passkey-unlock" disabled={!!busy} className={outlinedButton} onClick={() => { void handlePasskeyUnlock() }}>
                <Fingerprint className="w-4 h-4" aria-hidden="true" /> {busy === 'passkey' ? 'Waiting for passkey…' : 'Unlock with passkey'}
              </button>
              <p className="text-xs text-app-muted">Optional. Uses a passkey you set up earlier. The recovery code always works too.</p>
            </>
          )}
        </div>
      )}
    </AppModalSection>
  )

  const backupTab = code ? (
    <>
      <AppModalSection title="Back up">
        <button type="button" data-testid="cloud-backup-now" disabled={!!busy} className={primaryButton} onClick={() => { void handleBackupNow() }}>
          <CloudUpload className="w-4 h-4" aria-hidden="true" /> {busy === 'backup' ? 'Backing up…' : 'Back up now'}
        </button>
        <p className="text-xs text-app-muted">Encrypted on this device. The newest few backups are kept.</p>
      </AppModalSection>

      <AppModalSection title="Backup status">
        <button type="button" data-testid="cloud-backup-check-status" disabled={!!busy} className={secondaryButton} onClick={() => { void handleCheckStatus() }}>
          <CloudCheck className="w-4 h-4 text-sky-400" aria-hidden="true" /> {busy === 'check' ? 'Checking…' : 'Check Backup Status'}
        </button>
        {check && !checkStale ? (
          <div data-testid="cloud-backup-check-result" data-state={check.state} className="space-y-1 text-xs text-app-heading">
            <p className={`font-semibold flex items-start gap-1.5 ${CHECK_LOOK[check.state].color}`}>
              <span data-testid="cloud-backup-check-state-icon" className="inline-flex shrink-0 mt-px">
                {React.createElement(CHECK_LOOK[check.state].Icon, { className: 'w-4 h-4', 'aria-hidden': true })}
              </span>
              <span>{CHECK_TEXT[check.state]}</span>
            </p>
            {check.state === 'DIFFERENT' && check.differs && check.differs.length > 0 && (
              <p data-testid="cloud-backup-check-differs" className="text-app-muted">Not the same: {check.differs.map(part => PART_WORDS[part] ?? part).join(', ')}.</p>
            )}
            {check.localHasExtraHistory && (
              <p data-testid="cloud-backup-check-history-note" className="text-app-muted">Only performance history is different: this device has history the backup does not have yet. Restore keeps your history on purpose, so this is expected after a restore. Back up now to include it.</p>
            )}
            {check.reason && <p className="text-app-muted">{CHECK_REASONS[check.reason]}</p>}
            {check.latestAt && <p className="text-app-muted">Newest cloud backup: {when(check.latestAt)}</p>}
            <p className="text-app-muted">Checked {new Date(check.checkedAt).toLocaleString()} for this recovery code{isDevEnv ? ' (DEV)' : ''}.</p>
          </div>
        ) : (
          <p data-testid="cloud-backup-check-hint" className="text-xs text-app-muted">
            {checkStale ? 'Your data or the cloud changed since the last check. Check again.' : 'Not checked yet. Compares this device with the newest cloud backup. Nothing is uploaded or changed.'}
          </p>
        )}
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
                <span className="min-w-0 flex-1">
                  {renaming?.id === entry.id ? (
                    <form
                      className="flex items-center gap-2"
                      onSubmit={event => { event.preventDefault(); const { id, text } = renaming; setRenaming(null); void handleRename(id, text) }}
                    >
                      <input
                        autoFocus
                        data-testid="cloud-backup-name-input"
                        aria-label="Backup name"
                        maxLength={CLOUD_BACKUP_NAME_MAX}
                        value={renaming.text}
                        placeholder="Name this backup"
                        onChange={event => setRenaming({ id: entry.id, text: event.target.value })}
                        onKeyDown={event => { if (event.key === 'Escape') setRenaming(null) }}
                        className="min-h-11 min-w-0 flex-1 rounded-xl bg-app-base border border-app-border px-3 text-xs text-app-heading"
                      />
                      <button type="submit" data-testid="cloud-backup-name-save" className={secondaryButton}>Save</button>
                    </form>
                  ) : (
                    <>
                      {names[entry.id] && <span data-testid="cloud-backup-name" className="block font-semibold break-words">{names[entry.id]}</span>}
                      <span className={`block ${names[entry.id] ? 'text-app-muted' : 'font-semibold'}`}>{when(entry.createdAt)}{index === 0 ? ' (newest)' : ''}</span>
                      <span className="block text-app-muted">{kb(entry.size)}</span>
                    </>
                  )}
                </span>
                {renaming?.id !== entry.id && (
                  <button
                    type="button"
                    data-testid="cloud-backup-rename"
                    aria-label={names[entry.id] ? 'Rename this backup' : 'Name this backup'}
                    disabled={!!busy}
                    className={secondaryButton}
                    onClick={() => setRenaming({ id: entry.id, text: names[entry.id] ?? '' })}
                  >
                    <Pencil className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
                <button type="button" data-testid="cloud-backup-restore" disabled={!!busy} className={secondaryButton} onClick={() => { void handleRestore(entry) }}>
                  <RotateCcw className="w-4 h-4" aria-hidden="true" /> {busy === `restore:${entry.id}` ? 'Opening…' : 'Restore…'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-app-muted">Restore shows a preview first. Nothing changes until you choose Merge or Replace.</p>
      </AppModalSection>

      <button
        type="button"
        data-testid="cloud-backup-code-settings"
        aria-expanded={showCodeSettings}
        className={outlinedButton}
        onClick={() => { setShowCodeSettings(open => !open); setShowCode(false); setConfirmForget(false) }}
      >
        <KeyRound className="w-4 h-4" aria-hidden="true" /> Recovery code
      </button>
      {showCodeSettings && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <p data-testid="cloud-backup-code" className="flex-1 min-w-0 font-mono text-xs text-app-heading break-all">{showCode ? code : '••••-••••-••••-••••-••••-••••-••••-••••'}</p>
            <button type="button" aria-label={showCode ? 'Hide recovery code' : 'Show recovery code'} className={secondaryButton} onClick={() => setShowCode(value => !value)}>
              {showCode ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
            </button>
          </div>
          {passkeyOffered && (passkeyHash ? (
            <button type="button" data-testid="cloud-backup-passkey-remove" disabled={!!busy} className={outlinedButton} onClick={() => { void handlePasskeyRemove() }}>
              <Fingerprint className="w-4 h-4" aria-hidden="true" /> Remove passkey unlock
            </button>
          ) : (
            <button type="button" data-testid="cloud-backup-passkey-setup" disabled={!!busy} className={outlinedButton} onClick={() => { void handlePasskeySetup() }}>
              <Fingerprint className="w-4 h-4" aria-hidden="true" /> {busy === 'passkey' ? 'Waiting for passkey…' : 'Set up passkey'}
            </button>
          ))}
          {confirmForget ? (
            <button type="button" data-testid="cloud-backup-forget-confirm" className={outlinedButton} onClick={handleForget}>Confirm: remove the code from this device</button>
          ) : (
            <button type="button" data-testid="cloud-backup-forget" className={outlinedButton} onClick={() => setConfirmForget(true)}>Forget recovery code on this device</button>
          )}
        </div>
      )}
    </>
  ) : codeSetup

  const shareTab = code ? sharing('share') : (
    <div className="space-y-2">
      <p data-testid="cloud-share-needs-code" className="text-xs text-app-muted">Sharing uses your recovery code. Set one up in Backup first.</p>
      <button type="button" className={outlinedButton} onClick={() => setTab('backup')}>Go to Backup</button>
    </div>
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
      <div className="space-y-2">
        <p className="text-sm text-app-heading">
          <span className="text-app-muted">Status: </span>
          <span role="status" aria-live="polite" data-testid="cloud-backup-status">{statusText}</span>
        </p>
        {!enabled && (
          <button type="button" data-testid="cloud-backup-turn-on" className={outlinedButton} onClick={() => setCloudBackupEnabled(true)}>Turn on</button>
        )}
        {enabled && status === 'UNAVAILABLE' && (
          <>
            {statusDetail && <p data-testid="cloud-backup-status-detail" className="text-xs font-mono text-app-muted break-all">{statusDetail}</p>}
            <button type="button" data-testid="cloud-backup-check-again" className={outlinedButton} onClick={() => { setStatus('checking'); setStatusDetail(null); setStatusTick(tick => tick + 1) }}>Check again</button>
          </>
        )}
        {enabled && status === 'DISABLED' && (
          <p className="text-xs text-app-muted">This GTAR server has no cloud storage yet. Use Backup &amp; Restore for a file.</p>
        )}
      </div>

      {ready && (
        <div role="tablist" aria-label="Cloud Backup sections" className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-app-base border border-app-border">
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`cloud-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="cloud-tab-panel"
              data-testid={`cloud-tab-${id}`}
              onClick={() => { setTab(id); setFeedback(null) }}
              className={`min-h-11 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${tab === id ? 'bg-app-action text-app-on-action' : 'text-app-muted hover:text-app-heading'}`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      )}

      {feedback && (
        <p role={feedback.type === 'error' ? 'alert' : 'status'} data-testid="cloud-backup-feedback" className={feedback.type === 'error' ? tone.error : feedback.type === 'success' ? tone.success : tone.info}>
          {feedback.text}
        </p>
      )}

      {ready && (
        <div role="tabpanel" id="cloud-tab-panel" aria-labelledby={`cloud-tab-${tab}`} className="space-y-4">
          {tab === 'backup' ? backupTab : tab === 'share' ? shareTab : sharing('received')}
        </div>
      )}
    </AppModal>
  )
}

export default CloudBackupDialog
