// A software passkey for tests: makes registration and sign-in responses the way a browser would, with no network.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();

// Just enough CBOR for an attestation object and a COSE key.
function cbor(v: any): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([major << 5 | n]) : Buffer.from([major << 5 | 24, n]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('cbor: unsupported');
}

export class Authenticator {
  id = randomBytes(16);
  counter = 0;
  keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  origin = 'https://recipes.test';
  rpId = 'recipes.test';
  get credentialId() { return b64u(this.id); }

  private clientData(type: string, challenge: string) { return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false })); }
  private authData(flags: number, attested = false) {
    const count = Buffer.alloc(4); count.writeUInt32BE(this.counter);
    const parts: Uint8Array[] = [sha(this.rpId), Buffer.from([flags]), count];
    if (attested) {
      const jwk = this.keys.publicKey.export({ format: 'jwk' }) as any;
      const cose = cbor(new Map<number, any>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const len = Buffer.alloc(2); len.writeUInt16BE(this.id.length);
      parts.push(Buffer.alloc(16), len, this.id, cose);
    }
    return Buffer.concat(parts);
  }

  // `options` is what the server sent to navigator.credentials.create()
  register(options: any) {
    const clientDataJSON = this.clientData('webauthn.create', options.challenge);
    const attestationObject = cbor(new Map<string, any>([['fmt', 'none'], ['attStmt', new Map()], ['authData', this.authData(0x45, true)]]));
    return {
      id: this.credentialId, rawId: this.credentialId, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] },
    };
  }

  // Each assertion raises the counter, like a real authenticator.
  assert(options: any, { challenge = options.challenge, id = this.credentialId } = {}) {
    this.counter++;
    const clientDataJSON = this.clientData('webauthn.get', challenge), authenticatorData = this.authData(0x05);
    const signature = sign('sha256', Buffer.concat([authenticatorData, sha(clientDataJSON)]), this.keys.privateKey);
    return {
      id, rawId: id, type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform',
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature), userHandle: b64u(Buffer.from('x')) },
    };
  }
}
