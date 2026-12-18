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
  if (!reqOrHeaders || typeof reqOrHeaders !== 'object') return null;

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
  if (direct && direct.trim()) return direct.trim();

  const authHeader = getHeader('authorization');
  if (authHeader) {
    const match = authHeader.match(/^(?:tma|initdata|bearer)\s+(.+)$/i);
    if (match && match[1].trim()) return match[1].trim();
  }

  if (typeof reqOrHeaders.url === 'string') {
    try {
      const url = new URL(reqOrHeaders.url, 'http://localhost');
      const fromQuery = url.searchParams.get('initData') || url.searchParams.get('tgWebAppData');
      if (fromQuery && fromQuery.trim()) return fromQuery.trim();
    } catch {
      // Ignore malformed URL
    }
  }

  return null;
}

export async function verifyTelegramInitData(initData, botTokenOrOptions, maxAgeSecOrOptions = 86400) {
  let botToken = '';
  let maxAge = 86400;
  let nowSec = Math.floor(Date.now() / 1000);

  if (botTokenOrOptions && typeof botTokenOrOptions === 'object') {
    botToken = botTokenOrOptions.botToken ?? botTokenOrOptions.token ?? '';
    if (typeof botTokenOrOptions.maxAgeSeconds === 'number') {
      maxAge = botTokenOrOptions.maxAgeSeconds;
    } else if (typeof botTokenOrOptions.maxAgeSec === 'number') {
      maxAge = botTokenOrOptions.maxAgeSec;
    }
    if (typeof botTokenOrOptions.nowSeconds === 'number') {
      nowSec = botTokenOrOptions.nowSeconds;
    } else if (typeof botTokenOrOptions.nowSec === 'number') {
      nowSec = botTokenOrOptions.nowSec;
    } else if (typeof botTokenOrOptions.nowMs === 'number') {
      nowSec = Math.floor(botTokenOrOptions.nowMs / 1000);
    }
  } else {
    botToken = botTokenOrOptions ?? '';
  }

  if (maxAgeSecOrOptions && typeof maxAgeSecOrOptions === 'object') {
    if (typeof maxAgeSecOrOptions.maxAgeSeconds === 'number') {
      maxAge = maxAgeSecOrOptions.maxAgeSeconds;
    } else if (typeof maxAgeSecOrOptions.maxAgeSec === 'number') {
      maxAge = maxAgeSecOrOptions.maxAgeSec;
    }
    if (typeof maxAgeSecOrOptions.nowSeconds === 'number') {
      nowSec = maxAgeSecOrOptions.nowSeconds;
    } else if (typeof maxAgeSecOrOptions.nowSec === 'number') {
      nowSec = maxAgeSecOrOptions.nowSec;
    } else if (typeof maxAgeSecOrOptions.nowMs === 'number') {
      nowSec = Math.floor(maxAgeSecOrOptions.nowMs / 1000);
    }
  } else if (typeof maxAgeSecOrOptions === 'number') {
    maxAge = maxAgeSecOrOptions;
  }

  if (!initData || typeof initData !== 'string' || !initData.trim()) {
    return {
      ok: false,
      valid: false,
      code: 'MISSING_INIT_DATA',
      error: 'MISSING_INIT_DATA',
      reason: 'missing_init_data',
    };
  }
  if (!botToken || typeof botToken !== 'string' || !botToken.trim()) {
    return {
      ok: false,
      valid: false,
      code: 'MISSING_BOT_TOKEN',
      error: 'MISSING_BOT_TOKEN',
      reason: 'missing_bot_token',
    };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return {
      ok: false,
      valid: false,
      code: 'MISSING_HASH',
      error: 'MISSING_HASH',
      reason: 'missing_hash',
    };
  }

  const rawAuthDate = params.get('auth_date');
  if (rawAuthDate === null || !/^\d+$/.test(rawAuthDate)) {
    return {
      ok: false,
      valid: false,
      code: 'INVALID_AUTH_DATE',
      error: 'INVALID_AUTH_DATE',
      reason: 'invalid_auth_date',
    };
  }
  const authDate = Number(rawAuthDate);

  let user = null;
  const userRaw = params.get('user');
  if (userRaw !== null) {
    try {
      user = JSON.parse(userRaw);
    } catch {
      return {
        ok: false,
        valid: false,
        code: 'INVALID_USER_JSON',
        error: 'INVALID_USER_JSON',
        reason: 'invalid_user_json',
      };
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
    return {
      ok: false,
      valid: false,
      code: 'INVALID_HASH',
      error: 'INVALID_HASH',
      reason: 'invalid_hash',
    };
  }

  if (maxAge >= 0 && nowSec - authDate > maxAge) {
    return {
      ok: false,
      valid: false,
      code: 'INIT_DATA_EXPIRED',
      error: 'INIT_DATA_EXPIRED',
      reason: 'expired',
    };
  }

  const data = Object.fromEntries(params.entries());

  return {
    ok: true,
    valid: true,
    user,
    authDate,
    queryId: data.query_id ?? null,
    startParam: data.start_param ?? null,
    rawHash: bytesToHex(expectedSig),
    data,
  };
}
