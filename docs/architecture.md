# بازطراحی Ludo King روی Telegram Serverless (`tgcloud`)

## ۱. بررسی سیستم Reconnection در بازی‌های نوبتی
در بازی‌های نوبتیِ مبتنی بر HTTP/Polling یا کوتاه‌مدت (مناسب V8 Isolates در Telegram Serverless):
- **شناسه یکتای ترتیب (`seq`):** هر تغییر وضعیت در اتاق یک `seq` صعودی می‌گیرد.
- **دوره ارفاق (`GRACE_PERIOD`):** با قطع اتصال، نوبت بلافاصله باخته نمی‌شود؛ تایمر مهلت فعال می‌ماند.
- **جایگزینی موقت با بات (`BOT_FALLBACK`):** پس از اتمام مهلت، تسک پس‌زمینه (`tasks/turn-timeout.js`) نوبت را به جای بازیکن اجرا می‌کند تا بازی قفل نشود.
- **همگام‌سازی ترکیبی (`DELTA` / `SNAPSHOT`):** هنگام بازگشت، اگر `seq - lastSeq <= 50` باشد فقط رویدادهای ازدست‌رفته (`DELTA`) ارسال می‌شوند و در غیر این صورت وضعیت کامل (`SNAPSHOT`) برمی‌گردد.

## ۲. الگوریتم حرکت مهره‌ها و منطق قوانین Ludo
- مسیر مشترک ۵۲ خانه‌ای (`MAIN_TRACK_LENGTH = 52`) با آفست شروع اختصاصی هر رنگ (`red: 0, green: 13, yellow: 26, blue: 39`).
- نگاشت پیشرفت نسبی (`0` خانه شروع، `1..51` مسیر مشترک، `52..56` مسیر نهایی، `57` پایان) به اندیس جهانی برای تشخیص برخورد.
- خانه‌های امن (`SAFE_TRACK_INDICES`) مانع زدن مهره می‌شوند.
- قانون ۳ بار ۶ پیاپی و اعتبارسنجی کامل حرکات در سمت سرور (`tgcloud/lib/ludo-engine.js`).

## ۳. معماری بک‌اند روی Telegram Serverless
- **احراز هویت Mini App (`tgcloud/lib/telegram-auth.js`):** اعتبارسنجی امضای `initData` با HMAC-SHA256 طبق استاندارد `WebAppData`، بررسی انقضای `auth_date` و مقایسه زمان‌ثابت (`timingSafeEqual`).
- **اقتصاد درون‌بازی و تسویه (`tgcloud/lib/economy.js`):**
  - کسر حق‌ورودی (`ENTRY_FEE`) با بررسی موجودی و کلید یکتای `idempotency_key` در `coin_ledger`.
  - تسویه جایزه (`MATCH_WIN`) به صورت idempotent، ثبت `payout` در `match_players` و به‌روزرسانی `wins`، `losses`، `xp` و `level` در `users` هنگام پایان مسابقه (چه در `endpoints/game.js` و چه در `tasks/turn-timeout.js`).
- **Bot Handlers (`tgcloud/handlers/`):** راه‌اندازی Mini App و پاسخ به Callbackها.
- **Mini App Endpoints (`tgcloud/endpoints/game.js`):** Matchmaking، پرتاب تاس با `crypto.randomInt`، حرکت مهره و Reconnect Sync همراه با بررسی مالکیت رنگ (`FORBIDDEN_COLOR`).
- **ذخیره‌سازی دولایه (`tgcloud/db/schema.sql`):**
  - `kv` برای وضعیت داغِ اتاق‌های فعال و `eventLog` کوتاه‌مدت.
  - `db` (SQLite) برای جداول `users`، `matches`، `match_players`، `match_events` و `coin_ledger` (بدون اتکا به `FOREIGN KEY` در مایگریشن‌ها).
- **زمان‌بندی و واچ‌داگ:** ترکیب `schedules` در `tgcloud.jsonc` با `tasks/turn-timeout.js` برای آزادسازی نوبت‌های قفل‌شده و تسویه خودکار در صورت Forfeit یا برد بات.
