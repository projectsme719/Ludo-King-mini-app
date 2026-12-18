# Ludo King Mini App (Telegram Serverless)

بازطراحی بازی **Ludo King** در قالب Telegram Mini App روی پلتفرم **Telegram Serverless (`tgcloud`)** همراه با:
- موتور قوانین و RNG سمت سرور (`tgcloud/lib/ludo-engine.js`)
- ماشین وضعیت Reconnection و Bot Fallback (`tgcloud/lib/reconnection.js`)
- Endpoints بازی (`tgcloud/endpoints/game.js`)
- تسک زمان‌بندی‌شده واچ‌داگ نوبت (`tgcloud/tasks/turn-timeout.js`)
- مستندات معماری (`docs/architecture.md`)
