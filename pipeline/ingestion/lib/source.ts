export const UA = 'fudoki/0.1 (+https://github.com/fudoki-hensansitu/fudoki)'

export const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
