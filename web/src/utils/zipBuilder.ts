/**
 * Zero-dependency, synchronous, offline-capable PKZIP (Store / method 0) archive builder
 * with UTF-8 filename support (general purpose bit 11) and IEEE 802.3 CRC-32 checksums.
 */

export interface ZipEntryInput {
  name: string
  content: string | Uint8Array
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f)
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f)
  return { dosTime, dosDate }
}

/** Builds a valid ZIP archive byte array from the given entries. */
export function createZipBytes(entries: ZipEntryInput[], date = new Date()): Uint8Array {
  const encoder = new TextEncoder()
  const { dosTime, dosDate } = toDosTimeDate(date)
  const utf8Flag = 0x0800 // Bit 11: UTF-8 encoded filename

  interface PreparedEntry {
    nameBytes: Uint8Array
    dataBytes: Uint8Array
    crc: number
    offset: number
  }

  const prepared: PreparedEntry[] = []
  let localSectionSize = 0
  let centralSectionSize = 0

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name)
    const dataBytes = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content
    const crc = crc32(dataBytes)
    prepared.push({ nameBytes, dataBytes, crc, offset: localSectionSize })
    localSectionSize += 30 + nameBytes.length + dataBytes.length
    centralSectionSize += 46 + nameBytes.length
  }

  const totalSize = localSectionSize + centralSectionSize + 22
  const out = new Uint8Array(totalSize)
  const view = new DataView(out.buffer)

  // Local file headers + file data
  let pos = 0
  for (const item of prepared) {
    view.setUint32(pos, 0x04034b50, true) // Local file header signature
    view.setUint16(pos + 4, 20, true) // Version needed to extract (2.0)
    view.setUint16(pos + 6, utf8Flag, true) // General purpose bit flag (UTF-8)
    view.setUint16(pos + 8, 0, true) // Compression method: 0 (Store)
    view.setUint16(pos + 10, dosTime, true)
    view.setUint16(pos + 12, dosDate, true)
    view.setUint32(pos + 14, item.crc, true)
    view.setUint32(pos + 18, item.dataBytes.length, true) // Compressed size
    view.setUint32(pos + 22, item.dataBytes.length, true) // Uncompressed size
    view.setUint16(pos + 26, item.nameBytes.length, true)
    view.setUint16(pos + 28, 0, true) // Extra field length
    out.set(item.nameBytes, pos + 30)
    out.set(item.dataBytes, pos + 30 + item.nameBytes.length)
    pos += 30 + item.nameBytes.length + item.dataBytes.length
  }

  // Central directory headers
  const centralStart = pos
  for (const item of prepared) {
    view.setUint32(pos, 0x02014b50, true) // Central file header signature
    view.setUint16(pos + 4, 20, true) // Version made by
    view.setUint16(pos + 6, 20, true) // Version needed to extract
    view.setUint16(pos + 8, utf8Flag, true) // General purpose bit flag (UTF-8)
    view.setUint16(pos + 10, 0, true) // Compression method: 0 (Store)
    view.setUint16(pos + 12, dosTime, true)
    view.setUint16(pos + 14, dosDate, true)
    view.setUint32(pos + 16, item.crc, true)
    view.setUint32(pos + 20, item.dataBytes.length, true)
    view.setUint32(pos + 24, item.dataBytes.length, true)
    view.setUint16(pos + 28, item.nameBytes.length, true)
    view.setUint16(pos + 30, 0, true) // Extra field length
    view.setUint16(pos + 32, 0, true) // File comment length
    view.setUint16(pos + 34, 0, true) // Disk number start
    view.setUint16(pos + 36, 0, true) // Internal file attributes
    view.setUint32(pos + 38, 0, true) // External file attributes
    view.setUint32(pos + 42, item.offset, true) // Relative offset of local header
    out.set(item.nameBytes, pos + 46)
    pos += 46 + item.nameBytes.length
  }

  // End of central directory record (EOCD)
  view.setUint32(pos, 0x06054b50, true)
  view.setUint16(pos + 4, 0, true) // Number of this disk
  view.setUint16(pos + 6, 0, true) // Disk where central directory starts
  view.setUint16(pos + 8, prepared.length, true) // Entries on this disk
  view.setUint16(pos + 10, prepared.length, true) // Total entries
  view.setUint32(pos + 12, centralSectionSize, true)
  view.setUint32(pos + 16, centralStart, true)
  view.setUint16(pos + 20, 0, true) // Comment length

  return out
}

export function createZipBlob(entries: ZipEntryInput[], date = new Date()): Blob {
  const bytes = createZipBytes(entries, date)
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' })
}
