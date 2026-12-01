Trader World AI — FX Chart History Patch

Purpose
- Fixes the USD single-asset chart when the display currency is INR (or another supported currency).
- Uses Twelve Data historical FX candles first.
- If unavailable, uses existing Admin-synced MarketPriceHistory for USD/CCY or CCY/USD instruments.
- Inverts CCY/USD history when needed.
- Uses the current FX rate only as a final fallback.

Scope
- Replaces only:
  src/modules/user/market-data/user-market-data.service.ts
- Does not change Prisma schema, migrations, API routes, frontend, currency selector, watchlist, alerts, journal, or saved analysis.
- Creates a timestamped backup before replacing the file.

Install
1. Extract this ZIP into the backend project root:
   E:\Brainloop_Company's_Projext\master-backend\backend
2. Open PowerShell in that folder.
3. Run:
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-fx-chart-history.ps1
4. Run:
   npm.cmd run typecheck

Important
- The patch can only show a moving INR chart from stored history if the Admin-synced USD/INR (or INR/USD) instrument has at least two historical samples in MarketPriceHistory.
- It does not fabricate historical prices or change the actual FX rate.
