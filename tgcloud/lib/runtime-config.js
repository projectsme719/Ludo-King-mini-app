import { verifyTelegramInitData, extractInitDataFromRequest } from './telegram-auth.js';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/**
 * Resolves the Telegram Bot Token from runtime env without ever exposing secrets.
 */
export function resolveBotToken(ctx) {
  return ctx?.env?.TELEGRAM_BOT_TOKEN || ctx?.env?.BOT_TOKEN || null;
}

export async function authenticateRequest(ctx, req, body) {
  const initData = extractInitDataFromRequest(req) || body?.initData;
  const botToken = resolveBotToken(ctx);

  // Allow explicit dev bypass only when DEV_SKIP_AUTH=true is configured
  if (ctx?.env?.DEV_SKIP_AUTH === 'true' && !initData) {
    const devUserId = Number(body?.userId);
    if (!Number.isFinite(devUserId) || devUserId <= 0) {
      return { ok: false, response: json(401, { error: 'UNAUTHORIZED' }) };
    }
    return {
      ok: true,
      user: { id: devUserId, first_name: body?.firstName || 'Player' },
    };
  }

  if (!botToken) {
    return { ok: false, response: json(503, { error: 'BOT_TOKEN_NOT_CONFIGURED' }) };
  }

  const verified = await verifyTelegramInitData(initData, botToken);
  if (!verified.ok) {
    return { ok: false, response: json(401, { error: verified.error }) };
  }
  if (!verified.user?.id) {
    return { ok: false, response: json(401, { error: 'MISSING_TELEGRAM_USER' }) };
  }

  return { ok: true, user: verified.user };
}
