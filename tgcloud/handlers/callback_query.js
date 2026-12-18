export async function onCallbackQuery(ctx) {
  const query = ctx.update?.callback_query;
  if (!query) return;

  await ctx.telegram.answerCallbackQuery(query.id, {
    text: 'درخواست شما دریافت شد.',
  });
}
