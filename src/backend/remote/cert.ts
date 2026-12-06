import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto';

// A self-signed certificate for the home network, so passwords never travel in plain text over Wi-Fi.
// Node can make keys but no certificates, so the few parts of DER that a certificate needs are written here.

const len = (n: number) => (n < 128 ? Buffer.from([n]) : (() => { const b: number[] = []; while (n > 0) { b.unshift(n & 255); n = Math.floor(n / 256); } return Buffer.from([0x80 | b.length, ...b]); })());
const tlv = (tag: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
function oid(s: string): Buffer {
  const [a, b, ...rest] = s.split('.').map(Number); const out = [a * 40 + b];
  for (const n of rest) { const bytes = [n & 127]; let v = Math.floor(n / 128); while (v > 0) { bytes.unshift((v & 127) | 128); v = Math.floor(v / 128); } out.push(...bytes); }
  return tlv(0x06, Buffer.from(out));
}
const int = (b: Buffer) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const time = (d: Date) => { const s = d.toISOString().replace(/[-:T]/g, '').slice(0, 14); return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${s.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${s}Z`)); };
const name = (cn: string) => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
function ip(a: string): Buffer | null {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) return Buffer.from(a.split('.').map(Number));
  if (!a.includes(':')) return null; const [head, tail = ''] = a.split('::'); const h = head ? head.split(':') : []; const t = tail ? tail.split(':') : [];
  const all = a.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h; if (all.length !== 8) return null;
  return Buffer.concat(all.map((x) => { const b = Buffer.alloc(2); b.writeUInt16BE(parseInt(x || '0', 16)); return b; }));
}

export interface Cert { key: string; cert: string; fingerprint: string; names: string[]; notAfter: number }
/** A certificate for these addresses and host names, valid for 397 days, which is what browsers accept at most. */
export function makeCert(names: string[], now = new Date()): Cert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); const until = new Date(now.getTime() + 397 * 86400000); const from = new Date(now.getTime() - 3600000);
  const alt = names.map((n) => { const b = ip(n); return b ? tlv(0x87, b) : tlv(0x82, Buffer.from(n)); });
  const extensions = tlv(0xa3, seq(
    seq(oid('2.5.29.17'), tlv(0x04, seq(...alt))),
    seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), tlv(0x04, seq())),
    seq(oid('2.5.29.37'), tlv(0x04, seq(oid('1.3.6.1.5.5.7.3.1')))),
  ));
  const algorithm = seq(oid('1.2.840.10045.4.3.2'));
  const serial = randomBytes(16); serial[0] &= 0x7f; serial[0] |= 0x01;
  const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(serial), algorithm, name('Hearth on this computer'), seq(time(from), time(until)), name('Hearth on this computer'), publicKey.export({ type: 'spki', format: 'der' }), extensions);
  const signature = sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' });
  const der = seq(tbs, algorithm, tlv(0x03, Buffer.from([0]), signature));
  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert, fingerprint: fingerprint(cert), names, notAfter: until.getTime() };
}
/** SHA-256 of the certificate, as browsers show it. */
export const fingerprint = (pem: string) => new X509Certificate(pem).fingerprint256;
/** True when the certificate is its own and fits the key. */
export function sound(c: Pick<Cert, 'key' | 'cert'>): boolean {
  try { const x = new X509Certificate(c.cert); return x.verify(x.publicKey) && x.checkPrivateKey(createPrivateKey(c.key)); } catch { return false; }
}
export const certHash = (names: string[]) => createHash('sha256').update([...names].sort().join(',')).digest('hex').slice(0, 16);
