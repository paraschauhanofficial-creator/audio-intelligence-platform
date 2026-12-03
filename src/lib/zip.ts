// Tiny ZIP writer + reader for the browser (no package needed).
// Writer: "stored" entries (no compression — audio doesn't shrink anyway), so a ZIP of
// several hundred MB is just a Blob made of the files themselves. Max 4 GB (no ZIP64).
// Reader: stored and deflate entries (deflate via the built-in DecompressionStream), so a
// backup that was re-zipped by Windows/macOS still opens.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(data: Uint8Array, crc = 0): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export async function sha256Hex(data: Uint8Array | ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", data as ArrayBuffer);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function dosTime(d: Date) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

export interface ZipInput { name: string; data: Uint8Array }

/** Build a ZIP Blob from files (names may contain folders, e.g. "From the studio/master.wav"). */
export function makeZip(files: ZipInput[]): Blob {
  const enc = new TextEncoder(), parts: BlobPart[] = [], central: Uint8Array[] = [];
  const { time, date } = dosTime(new Date());
  let offset = 0;
  const used = new Set<string>();
  for (const f of files) {
    let name = f.name.replace(/\\/g, "/").replace(/^\/+/, "");
    for (let i = 2; used.has(name.toLowerCase()); i++) name = f.name.replace(/(\.[^./]+)?$/, ` (${i})$1`);
    used.add(name.toLowerCase());
    const nb = enc.encode(name), crc = crc32(f.data), size = f.data.length;
    if (offset + size > 0xfffffff0) throw new Error("The backup would be over 4 GB — archive this session in two parts.");
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true);
    lh.setUint16(26, nb.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, nb as Uint8Array<ArrayBuffer>, f.data as Uint8Array<ArrayBuffer>);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true);
    ch.setUint16(28, nb.length, true); ch.setUint32(42, offset, true);
    const c = new Uint8Array(46 + nb.length); c.set(new Uint8Array(ch.buffer)); c.set(nb, 46); central.push(c);
    offset += 30 + nb.length + size;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, central.length, true); end.setUint16(10, central.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...(central as Uint8Array<ArrayBuffer>[]), end.buffer], { type: "application/zip" });
}

export interface ZipEntry { name: string; size: number; read: () => Promise<Uint8Array> }

/** List a ZIP's files (folders skipped); each entry reads its bytes on demand. */
export async function readZip(file: Blob): Promise<ZipEntry[]> {
  const tailLen = Math.min(file.size, 65557);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("That file isn't a ZIP (or it's damaged).");
  const count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff) throw new Error("ZIP64 backups (over 4 GB) aren't supported here — add the files one by one instead.");
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder(), out: ZipEntry[] = [];
  for (let p = 0, i = 0; i < count && p + 46 <= cd.byteLength; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = cd.getUint16(p + 10, true), csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
    const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true), lho = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith("/")) continue;
    out.push({
      name, size: usize,
      read: async () => {
        const lh = new DataView(await file.slice(lho, lho + 30).arrayBuffer());
        const start = lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
        const raw = file.slice(start, start + csize);
        if (method === 0) return new Uint8Array(await raw.arrayBuffer());
        if (method === 8 && typeof DecompressionStream !== "undefined") {
          const s = raw.stream().pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat));
          return new Uint8Array(await new Response(s).arrayBuffer());
        }
        throw new Error(`${name}: this ZIP uses a compression this browser can't open — add the file on its own instead.`);
      },
    });
  }
  return out;
}

/** Save a Blob as a download (kept alive a minute for Safari/Firefox). */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
