/**
 * #689 recovery code and client-side encryption. No Google sign-in: the recovery code is the only
 * key. From it the device derives (HKDF-SHA-256) a vault id, which addresses the backups, and an
 * AES-GCM key, which encrypts them. The code itself is never sent anywhere; the server only sees the
 * vault id and ciphertext. Losing the code means the cloud backup cannot be opened by anyone.
 */

// Crockford base32: no I, L, O or U, so a code read aloud or typed from paper is hard to get wrong.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_BYTES = 20 // 160 bits
export const RECOVERY_CODE_LENGTH = 32
const FORMAT_VERSION = 1
const IV_BYTES = 12
const SALT = new TextEncoder().encode('gtar-cloud-backup-v1')

export interface Vault { id: string; key: CryptoKey }

export function generateRecoveryCode(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = b => crypto.getRandomValues(b)): string {
  const bytes = random(new Uint8Array(CODE_BYTES))
  let bits = 0, value = 0, out = ''
  for (const byte of bytes) {
    value = ((value & 0xff) << 8) | byte // fewer than 5 bits are ever left over
    bits += 8
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  return formatRecoveryCode(out)
}

/** Groups of four for reading and writing down: XXXX-XXXX-…-XXXX. */
export function formatRecoveryCode(code: string): string {
  return (code.match(/.{1,4}/g) ?? []).join('-')
}

/** Accepts any case, spaces and dashes; maps look-alike letters. Null when it cannot be a code. */
export function normalizeRecoveryCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (code.length !== RECOVERY_CODE_LENGTH) return null
  for (const char of code) if (!ALPHABET.includes(char)) return null
  return code
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('')

export async function deriveVault(code: string): Promise<Vault> {
  const normalized = normalizeRecoveryCode(code)
  if (!normalized) throw new Error('INVALID_RECOVERY_CODE')
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalized), 'HKDF', false, ['deriveBits', 'deriveKey'])
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: new TextEncoder().encode(info) })
  const id = hex(await crypto.subtle.deriveBits(hkdf('vault-id'), material, 256))
  const key = await crypto.subtle.deriveKey(hkdf('backup-key'), material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return { id, key }
}

/** Layout: [version byte][12-byte IV][AES-GCM ciphertext + tag]. The vault id is bound as associated data. */
export async function encryptBackup(vault: Vault, json: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(vault.id) }, vault.key, new TextEncoder().encode(json))
  const out = new Uint8Array(1 + IV_BYTES + cipher.byteLength)
  out[0] = FORMAT_VERSION
  out.set(iv, 1)
  out.set(new Uint8Array(cipher), 1 + IV_BYTES)
  return out
}

/** Throws when the data was changed, belongs to another code or uses an unknown format. */
export async function decryptBackup(vault: Vault, data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (bytes.length <= 1 + IV_BYTES || bytes[0] !== FORMAT_VERSION) throw new Error('UNKNOWN_FORMAT')
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(1, 1 + IV_BYTES), additionalData: new TextEncoder().encode(vault.id) },
      vault.key, bytes.slice(1 + IV_BYTES))
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('INTEGRITY_CHECK_FAILED')
  }
}
