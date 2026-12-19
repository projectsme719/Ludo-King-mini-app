export async function onCallbackQuery(ctx) {
  const query = ctx.update?.callback_query;
  if (!query) return;

  const miniAppUrl = ctx.env?.MINI_APP_URL || 'https://app.tgcloud.ai/';

  if (query.data === 'bot_status') {
    await ctx.telegram.answerCallbackQuery(query.id, {
      text: `فعال و متصل به Mini App: ${miniAppUrl}`,
      show_alert: false,
    });
    return;
  }

  await ctx.telegram.answerCallbackQuery(query.id, {
    text: 'درخواست شما دریافت شد.',
  });
}

export default onCallbackQuery;
