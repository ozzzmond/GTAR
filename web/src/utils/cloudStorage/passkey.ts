/**
 * #773 optional passkey unlock for Cloud Backup. A WebAuthn passkey with the PRF extension gives
 * this device a secret that only the authenticator can reproduce. The recovery code is wrapped
 * (AES-GCM) with a key derived from that secret; the wrapped bytes are stored in the cloud under the
 * hash of the credential id, so a fresh browser that holds the same synced passkey can find and open
 * them. Plain passkey sign-in is not enough: without a PRF result nothing can be unwrapped.
 * The passkey is only an unlock method. Losing it never loses the vault: the recovery code still opens it.
 * Neither the PRF output nor the recovery code is ever sent or logged.
 */
import { normalizeRecoveryCode, formatRecoveryCode } from './vault'

const PRF_SALT = new TextEncoder().encode('gtar-cloud-backup-passkey-prf-v1')
const HKDF_SALT = new TextEncoder().encode('gtar-cloud-backup-passkey-v1')
const FORMAT_VERSION = 1
const IV_BYTES = 12
const RP_NAME = 'GTAR Cloud Backup'

export class PasskeyError extends Error {
  readonly code: string
  constructor(code: string) { super(code); this.code = code }
}

const hex = (buffer: ArrayBuffer | Uint8Array) => [...new Uint8Array(buffer instanceof Uint8Array ? buffer : buffer)].map(b => b.toString(16).padStart(2, '0')).join('')
const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n))

export const passkeysSupported = (): boolean =>
  typeof window !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.credentials && typeof window.PublicKeyCredential === 'function'

/** SHA-256 of the credential id: the cloud address of the wrapped code. */
export async function credentialHash(credentialId: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = credentialId instanceof Uint8Array ? credentialId : new Uint8Array(credentialId)
  return hex(await crypto.subtle.digest('SHA-256', bytes.slice().buffer))
}

async function wrapKey(prfOutput: ArrayBuffer | Uint8Array): Promise<CryptoKey> {
  const raw = prfOutput instanceof Uint8Array ? prfOutput.slice().buffer : prfOutput
  const material = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: HKDF_SALT, info: new TextEncoder().encode('wrap-recovery-code') },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** Layout: [version][12-byte IV][AES-GCM ciphertext + tag]; the credential hash is the associated data. */
export async function wrapRecoveryCode(code: string, prfOutput: ArrayBuffer | Uint8Array, credHash: string): Promise<Uint8Array> {
  const normalized = normalizeRecoveryCode(code)
  if (!normalized) throw new PasskeyError('INVALID_RECOVERY_CODE')
  const iv = random(IV_BYTES)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(credHash) },
    await wrapKey(prfOutput), new TextEncoder().encode(normalized))
  const out = new Uint8Array(1 + IV_BYTES + cipher.byteLength)
  out[0] = FORMAT_VERSION
  out.set(iv, 1)
  out.set(new Uint8Array(cipher), 1 + IV_BYTES)
  return out
}

/** Returns the formatted recovery code; throws PASSKEY_UNLOCK_FAILED when the secret or data do not match. */
export async function unwrapRecoveryCode(data: ArrayBuffer | Uint8Array, prfOutput: ArrayBuffer | Uint8Array, credHash: string): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (bytes.length <= 1 + IV_BYTES || bytes[0] !== FORMAT_VERSION) throw new PasskeyError('PASSKEY_UNLOCK_FAILED')
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(1, 1 + IV_BYTES), additionalData: new TextEncoder().encode(credHash) },
      await wrapKey(prfOutput), bytes.slice(1 + IV_BYTES))
    const code = normalizeRecoveryCode(new TextDecoder().decode(plain))
    if (!code) throw new Error('bad')
    return formatRecoveryCode(code)
  } catch {
    throw new PasskeyError('PASSKEY_UNLOCK_FAILED')
  }
}

interface PrfExtensionResults { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } }
const prfResult = (credential: PublicKeyCredential): ArrayBuffer | null =>
  (credential.getClientExtensionResults() as PrfExtensionResults).prf?.results?.first ?? null

function mapDomError(error: unknown): PasskeyError {
  if (error instanceof PasskeyError) return error
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'AbortError') return new PasskeyError('PASSKEY_CANCELLED')
  if (name === 'NotSupportedError' || name === 'SecurityError') return new PasskeyError('PASSKEY_UNSUPPORTED')
  return new PasskeyError('PASSKEY_FAILED')
}

const prfOptions = { prf: { eval: { first: PRF_SALT } } } as AuthenticationExtensionsClientInputs

/** Creates a discoverable passkey and returns its id and PRF output. Throws PASSKEY_NO_PRF when unsupported. */
export async function createPasskey(): Promise<{ credentialId: Uint8Array; prfOutput: ArrayBuffer }> {
  if (!passkeysSupported()) throw new PasskeyError('PASSKEY_UNSUPPORTED')
  try {
    const created = await navigator.credentials.create({ publicKey: {
      rp: { name: RP_NAME },
      user: { id: random(16), name: 'gtar-cloud-backup', displayName: RP_NAME },
      // The challenge only satisfies the API: nothing here is a server sign-in.
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      extensions: prfOptions,
    } }) as PublicKeyCredential | null
    if (!created) throw new PasskeyError('PASSKEY_CANCELLED')
    const prf = (created.getClientExtensionResults() as PrfExtensionResults).prf
    if (!prf?.enabled && !prf?.results?.first) throw new PasskeyError('PASSKEY_NO_PRF')
    const credentialId = new Uint8Array(created.rawId)
    // Some providers only return the PRF output on sign-in, so ask once more with this credential.
    const output = prfResult(created) ?? await assertPrf(credentialId)
    return { credentialId, prfOutput: output }
  } catch (error) { throw mapDomError(error) }
}

async function assertPrf(credentialId: Uint8Array): Promise<ArrayBuffer> {
  const got = await navigator.credentials.get({ publicKey: {
    challenge: random(32), userVerification: 'required',
    allowCredentials: [{ type: 'public-key', id: credentialId.slice().buffer }], extensions: prfOptions,
  } }) as PublicKeyCredential | null
  const output = got ? prfResult(got) : null
  if (!output) throw new PasskeyError('PASSKEY_NO_PRF')
  return output
}

/** Fresh-browser sign-in: the browser lists the passkeys it holds for this site, no stored data needed. */
export async function getPasskeyUnlock(): Promise<{ credentialId: Uint8Array; prfOutput: ArrayBuffer }> {
  if (!passkeysSupported()) throw new PasskeyError('PASSKEY_UNSUPPORTED')
  try {
    const got = await navigator.credentials.get({ publicKey: { challenge: random(32), userVerification: 'required', extensions: prfOptions } }) as PublicKeyCredential | null
    if (!got) throw new PasskeyError('PASSKEY_CANCELLED')
    const output = prfResult(got)
    if (!output) throw new PasskeyError('PASSKEY_NO_PRF')
    return { credentialId: new Uint8Array(got.rawId), prfOutput: output }
  } catch (error) { throw mapDomError(error) }
}
