const textEncoder = new TextEncoder();

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto subtle API is unavailable in this runtime.');
  }
  return subtle;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hmacSha256Raw(keyBytes, dataBytes) {
  const subtle = getSubtle();
  const key = await subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign('HMAC', key, dataBytes);
  return new Uint8Array(sig);
}

export async function createSecretKey(botToken) {
  const keyBytes = textEncoder.encode('WebAppData');
  const tokenBytes = textEncoder.encode(botToken);
  return hmacSha256Raw(keyBytes, tokenBytes);
}

export function parseInitData(initData) {
  if (!initData || typeof initData !== 'string') return {};
  const params = new URLSearchParams(initData);
  const parsed = {};
  for (const [key, value] of params.entries()) {
    parsed[key] = value;
  }
  return parsed;
}

export function extractInitDataFromRequest(reqOrHeaders = {}) {
  if (!reqOrHeaders || typeof reqOrHeaders !== 'object') return '';

  const headers =
    reqOrHeaders.headers && typeof reqOrHeaders.headers === 'object'
      ? reqOrHeaders.headers
      : reqOrHeaders;

  const getHeader = (name) => {
    if (typeof headers.get === 'function') {
      return headers.get(name) || headers.get(name.toLowerCase()) || '';
    }
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target && typeof v === 'string') {
        return v;
      }
    }
    return '';
  };

  const direct =
    getHeader('x-telegram-init-data') ||
    getHeader('x-init-data') ||
    (typeof reqOrHeaders.initData === 'string' ? reqOrHeaders.initData : '');
  if (direct) return direct.trim();

  const authHeader = getHeader('authorization');
  if (authHeader) {
    const match = authHeader.match(/^(?:tma|initdata|bearer)\s+(.+)$/i);
    if (match) return match[1].trim();
  }

  if (typeof reqOrHeaders.url === 'string') {
    try {
      const url = new URL(reqOrHeaders.url, 'http://localhost');
      const fromQuery = url.searchParams.get('initData') || url.searchParams.get('tgWebAppData');
      if (fromQuery) return fromQuery.trim();
    } catch {
      // Ignore malformed URL
    }
  }

  return '';
}

export async function verifyTelegramInitData(initData, botToken, maxAgeSec = 86400) {
  if (!initData || !botToken) {
    return { valid: false, reason: 'missing_input' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return { valid: false, reason: 'missing_hash' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  if (maxAgeSec > 0 && authDate > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - authDate > maxAgeSec) {
      return { valid: false, reason: 'expired' };
    }
  }

  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key !== 'hash') {
      pairs.push(`${key}=${value}`);
    }
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = await createSecretKey(botToken);
  const expectedSig = await hmacSha256Raw(secretKey, textEncoder.encode(dataCheckString));
  const actualSig = hexToBytes(hash);

  if (!actualSig || !timingSafeEqualBytes(expectedSig, actualSig)) {
    return { valid: false, reason: 'invalid_hash' };
  }

  let user = null;
  const userRaw = params.get('user');
  if (userRaw) {
    try {
      user = JSON.parse(userRaw);
    } catch {
      user = null;
    }
  }

  return {
    valid: true,
    user,
    authDate,
    rawHash: bytesToHex(expectedSig),
    data: Object.fromEntries(params.entries()),
  };
}
