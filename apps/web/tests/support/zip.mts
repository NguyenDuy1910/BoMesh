/**
 * A minimal ZIP writer for tests (CRC left 0: the reader doesn't check it). `deflate` members use deflate-raw;
 * `encrypted` only sets the flag bit, as a password-protected archive would.
 */
export async function makeZip(
  members: { path: string; body: string | Uint8Array; deflate?: boolean; utf8Flag?: boolean; encrypted?: boolean }[],
): Promise<Blob> {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const m of members) {
    const name = enc.encode(m.path);
    const raw = typeof m.body === "string" ? enc.encode(m.body) : m.body;
    const data = m.deflate ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()) : raw;
    const flags = (m.utf8Flag === false ? 0 : 0x800) | (m.encrypted ? 1 : 0);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, m.deflate ? 8 : 0, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    locals.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(8, flags, true);
    cen.setUint16(10, m.deflate ? 8 : 0, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, raw.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const dirSize = central.reduce((n, part) => n + part.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, members.length, true);
  eocd.setUint16(10, members.length, true);
  eocd.setUint32(12, dirSize, true);
  eocd.setUint32(16, offset, true);
  return new Blob([...locals, ...central, new Uint8Array(eocd.buffer)]);
}
