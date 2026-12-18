import crypto from 'node:crypto';

const DEFAULT_MAX_AGE_SECONDS = 86400; // 24 hours

function timingSafeHexEqual(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string') return false;
  if (aHex.length !== bHex.length || aHex.length % 2 !== 0) return false;
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Validates Telegram Mini App initData string using HMAC-SHA256 per Telegram Bot API spec:
 * secret_key = HMAC_SHA256("WebAppData", bot_token)
 * data_check_string = sorted key=value pairs (excluding hash), joined by '\n'
 * expected_hash = HMAC_SHA256(secret_key, data_check_string)
 */
export function verifyTelegramInitData(initData, botToken, options = {}) {
  if (!initData || typeof initData !== 'string') {
    return { ok: false, error: 'MISSING_INIT_DATA' };
  }
  if (!botToken || typeof botToken !== 'string') {
    return { ok: false, error: 'MISSING_BOT_TOKEN' };
  }

  const maxAgeSeconds = options.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return { ok: false, error: 'MISSING_HASH' };
  }

  const authDateRaw = params.get('auth_date');
  const authDate = authDateRaw ? Number(authDateRaw) : NaN;
  if (!Number.isFinite(authDate)) {
    return { ok: false, error: 'INVALID_AUTH_DATE' };
  }
  if (maxAgeSeconds > 0 && nowSeconds - authDate > maxAgeSeconds) {
    return { ok: false, error: 'INIT_DATA_EXPIRED' };
  }

  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash' || key === 'signature') continue;
    pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  if (!timingSafeHexEqual(expectedHash, hash.toLowerCase())) {
    return { ok: false, error: 'INVALID_HASH' };
  }

  let user = null;
  const rawUser = params.get('user');
  if (rawUser) {
    try {
      user = JSON.parse(rawUser);
    } catch {
      return { ok: false, error: 'INVALID_USER_JSON' };
    }
  }

  return {
    ok: true,
    authDate,
    queryId: params.get('query_id') || null,
    startParam: params.get('start_param') || null,
    user,
  };
}

export function extractInitDataFromRequest(req) {
  const headerInitData = req.headers.get('x-telegram-init-data');
  if (headerInitData) return headerInitData;
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('tma ')) {
    return authHeader.slice(4).trim();
  }
  return null;
}
