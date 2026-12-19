export async function onMessage(ctx) {
  const text = ctx.update?.message?.text || '';
  const chatId = ctx.update?.message?.chat?.id;
  if (!chatId) return;

  const miniAppUrl = ctx.env?.MINI_APP_URL || 'https://app.tgcloud.ai/';

  if (text.startsWith('/start')) {
    await ctx.telegram.sendMessage(
      chatId,
      'به Ludo King Mini App خوش آمدید! برای شروع بازی دکمه Mini App را بزنید.',
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🎮 اجرای بازی Ludo', web_app: { url: miniAppUrl } }],
            [{ text: '📊 وضعیت ربات', callback_data: 'bot_status' }],
          ],
        },
      }
    );
  }
}

export default onMessage;
