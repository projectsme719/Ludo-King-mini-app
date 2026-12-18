import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyTelegramInitData, extractInitDataFromRequest } from '../tgcloud/lib/telegram-auth.js';

const BOT_TOKEN = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';

function buildInitData(entries, botToken = BOT_TOKEN) {
  const params = new URLSearchParams();
  const pairs = [];
  for (const [k, v] of Object.entries(entries)) {
    params.set(k, String(v));
    pairs.push(`${k}=${v}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

test('verifyTelegramInitData accepts valid HMAC-SHA256 initData and parses user', async () => {
  const nowSeconds = 1_700_000_000;
  const user = { id: 987654321, first_name: 'Ali', username: 'ali_tg' };
  const initData = buildInitData({
    auth_date: nowSeconds - 60,
    query_id: 'AAHdF6IQAAAAAN0XkAA',
    start_param: 'ref_123',
    user: JSON.stringify(user),
  });

  const res = await verifyTelegramInitData(initData, BOT_TOKEN, { nowSeconds, maxAgeSeconds: 3600 });
  assert.equal(res.ok, true);
  assert.equal(res.authDate, nowSeconds - 60);
  assert.equal(res.queryId, 'AAHdF6IQAAAAAN0XkAA');
  assert.equal(res.startParam, 'ref_123');
  assert.deepEqual(res.user, user);
});

test('verifyTelegramInitData rejects tampered hash, wrong bot token, or expired auth_date', async () => {
  const nowSeconds = 1_700_000_000;
  const valid = buildInitData({
    auth_date: nowSeconds - 10,
    user: JSON.stringify({ id: 1, first_name: 'Test' }),
  });

  // Wrong token
  assert.equal((await verifyTelegramInitData(valid, 'wrong:token', { nowSeconds })).error, 'INVALID_HASH');

  // Tampered hash
  const tampered = valid.replace(/hash=[0-9a-f]+/, 'hash=' + '0'.repeat(64));
  assert.equal((await verifyTelegramInitData(tampered, BOT_TOKEN, { nowSeconds })).error, 'INVALID_HASH');

  // Expired auth_date
  const expired = buildInitData({
    auth_date: nowSeconds - 1000,
    user: JSON.stringify({ id: 1, first_name: 'Test' }),
  });
  assert.equal(
    (await verifyTelegramInitData(expired, BOT_TOKEN, { nowSeconds, maxAgeSeconds: 60 })).error,
    'INIT_DATA_EXPIRED'
  );
});

test('verifyTelegramInitData rejects missing inputs, malformed auth_date, and bad user JSON', async () => {
  assert.equal((await verifyTelegramInitData('', BOT_TOKEN)).error, 'MISSING_INIT_DATA');
  assert.equal((await verifyTelegramInitData('auth_date=123&hash=aa', '')).error, 'MISSING_BOT_TOKEN');
  assert.equal((await verifyTelegramInitData('auth_date=123', BOT_TOKEN)).error, 'MISSING_HASH');

  const badDate = buildInitData({ auth_date: 'not-a-number', hash: undefined });
  assert.equal((await verifyTelegramInitData(badDate, BOT_TOKEN)).error, 'INVALID_AUTH_DATE');

  const badUser = buildInitData({ auth_date: 1700000000, user: '{bad-json' });
  assert.equal(
    (await verifyTelegramInitData(badUser, BOT_TOKEN, { nowSeconds: 1700000010 })).error,
    'INVALID_USER_JSON'
  );
});

test('extractInitDataFromRequest reads header or tma Authorization scheme', () => {
  const reqHeader = new Request('https://example.com', {
    headers: { 'x-telegram-init-data': 'auth_date=1&hash=abc' },
  });
  assert.equal(extractInitDataFromRequest(reqHeader), 'auth_date=1&hash=abc');

  const reqAuth = new Request('https://example.com', {
    headers: { Authorization: 'tma auth_date=2&hash=def' },
  });
  assert.equal(extractInitDataFromRequest(reqAuth), 'auth_date=2&hash=def');

  const reqEmpty = new Request('https://example.com');
  assert.equal(extractInitDataFromRequest(reqEmpty), null);
});
