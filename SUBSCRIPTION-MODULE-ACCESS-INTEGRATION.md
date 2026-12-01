# TraderWorldAI Subscription, Free Tier and Daily AI Limit Integration

## Product rules

- **Free** is the default package for an account without an active paid subscription.
- Free users can run **2 AI analyses per UTC calendar day**. The counter resets at 00:00 UTC.
- Free menu access is limited to: Overview, AI Assistant, Tool Library, Trader Passport, Watchlist, Alerts, Journal, Credits & Usage, Subscriptions, and Help & Resources.
- Other AI/research modules are locked until a paid package includes their module slugs.
- **Plus** is a full-access package draft: all menu modules are preselected and its daily AI limit is blank (unlimited). The admin must enter the actual price and enable it.
- A paid package can use a numeric `aiAnalysesPerDay` limit. `null` means unlimited. A paid plan's selected module slugs remain in `SubscriptionPlan.modules`.
- The existing $10 AI Assistant standalone package remains separate and can include only `ai-assistant`.

## Prisma changes included

`SubscriptionPlan` now includes:

- `isDefaultFree Boolean @default(false)` — marks the single default Free plan. Enforce only one enabled default Free plan in the admin API.
- `aiAnalysesPerDay Int?` — per-plan daily AI analysis allowance; `null` means no daily analysis cap for a paid plan; existing credit and budget controls still apply.

`AiDailyUsage` is a new table keyed uniquely by `(userId, usageDate)` with an `analyses` counter. It must be incremented atomically by the backend. `User.aiDailyUsage` is the corresponding relation.

The installer only copies the Prisma schema files. It does **not** run a database migration. After reviewing the resulting schema and database, create and deploy a migration deliberately:

```powershell
npx prisma migrate dev --name add_free_tier_ai_daily_limits
npx prisma generate
```

For production deployments, commit the migration produced in development and run `npx prisma migrate deploy`; do not use `db push` as a substitute for a reviewed migration.

## Required backend work (not included in the supplied frontend ZIP)

The uploaded `src (5)(1).zip` is a Next.js user-frontend tree (`src/app`, `src/components`, `src/services`) and does not contain the Express/API subscription controllers or the `/user/ai/chat` server handler. The local backend target path supplied by the user is known, but its source files were not uploaded for direct editing. The installer places this contract in the backend directory; it does not fabricate or overwrite unknown controllers.

### 1. Effective plan resolution

For the authenticated user ID from the verified session/token:

1. Look up the user's current `UserSubscription` where `status=ACTIVE`, `startAt <= now`, and `expiresAt > now`, including its `SubscriptionPlan`.
2. If found, use that paid plan's `modules` and `aiAnalysesPerDay`.
3. If no active paid subscription exists, load the single enabled `SubscriptionPlan` where `isDefaultFree=true`. Return that plan's free module list and `aiAnalysesPerDay=2`. If no Free plan has been configured yet, use the same fixed Free defaults above until it is configured.
4. Never accept `userId`, module slugs, plan ID, limit, or remaining quota from the browser as authoritative.

Authenticated `GET /user/subscriptions/access` should return:

```json
{
  "success": true,
  "data": {
    "hasActiveSubscription": false,
    "isDefaultFree": true,
    "planId": "free-plan-id",
    "planName": "Free",
    "expiresAt": null,
    "modules": ["overview", "ai-assistant", "tool-library", "trader-passport", "watchlist", "alerts", "journal", "credits-usage", "subscriptions", "help-resources"],
    "aiAnalysesPerDay": 2,
    "aiUsage": { "limit": 2, "used": 0, "remaining": 2, "resetsAt": "2026-11-29T00:00:00.000Z" }
  }
}
```

For paid plans, set `hasActiveSubscription=true`, return the paid plan's modules, and return its `aiAnalysesPerDay` and usage. `remaining=null` means unlimited.

### 2. Enforce quota in every AI endpoint

All AI-backed endpoints/tools (including `/user/ai/chat`, chart/strategy analysis, market/news analyzers and daily briefs) must call one shared quota service before invoking the AI provider. Each actual analysis request consumes one analysis. Do not rely on frontend counters.

Use the `AiDailyUsage` row for the current UTC date. Reserve one slot atomically in a database transaction, e.g. create the row if missing, then `updateMany` with `where: { userId, usageDate, analyses: { lt: limit } }` and `data: { analyses: { increment: 1 } }`. If the affected row count is zero, return HTTP `429` with `{ success:false, code:"AI_DAILY_LIMIT", message:"Daily AI analysis limit reached", details:{limit,used,remaining:0,resetsAt} }`. Release a reservation if the provider call fails before a usable analysis is returned. The transaction/update must be atomic so two simultaneous calls cannot both consume the final slot.

For paid plans with `aiAnalysesPerDay=null`, bypass the per-day cap but continue applying existing plan-credit, global, rate, concurrency and budget protections. Do not let a zero Free-plan credit balance block the dedicated two-per-day Free allowance.

On successful AI analysis, include current usage in the response:

```json
{
  "success": true,
  "reply": "...",
  "usage": { "limit": 2, "used": 1, "remaining": 1, "resetsAt": "2026-11-29T00:00:00.000Z" }
}
```

### 3. Enforce module entitlement at the API

For each paid module endpoint, derive the effective plan from the authenticated user and require the matching module slug. In particular, `/user/ai/chat` requires `ai-assistant`; the Free plan is explicitly configured to include this module but only 2 analyses/day. Return HTTP `403` with code `MODULE_NOT_INCLUDED` when the plan lacks the module. Frontend blur/lock behavior is only a usability layer.

### 4. Admin plan API

The admin create/update plan endpoints must persist `modules`, `isDefaultFree`, and `aiAnalysesPerDay`. Validate that a default Free plan has `price=0` and `aiAnalysesPerDay=2`, and enforce only one enabled `isDefaultFree` plan. Preserve existing plan fields and existing payment-verification/approval flow.

## Frontend environment

Set `NEXT_PUBLIC_USER_APP_URL` in the Admin Frontend to the deployed user frontend origin (origin only; do not append `/api`). The user frontend reads authenticated access from the backend API configured by `NEXT_PUBLIC_API_URL`.

## Security / deployment note

The user interface can display the Free allowance and Plus upsell, but it cannot enforce a daily quota securely by itself. Do not advertise the quota as protected until the backend quota service and API responses above have been implemented and tested.

---

## Public pricing + Contact form + Admin Sales & Leads connection (added 2026-11-28)

### What the patch changes

- The public user landing/pricing section no longer reads the static `plans` array or renders the hard-coded demo package builder.
- It requests `GET /api/public/subscriptions/plans` and renders only rows with `SubscriptionPlan.enabled = true`. If no plans are enabled, it shows an empty state instead of inventing Starter/AI/demo plans.
- The plan CTA carries the selected `planId` to `/register` as a query parameter. The client-provided displayed price is not treated as payment proof.
- The user Contact form sends `POST /api/public/contact`; it no longer stores a pretend local-only draft.
- The public contact endpoint creates/updates a `SalesLead` and creates one `SalesEnquiry` in a Prisma transaction. This makes the submission available in the admin Sales & Leads list.
- The admin Sales & Leads client uses the live API only (not its temporary mock fixtures) and refreshes the CRM view every 30 seconds.
- Admin Sales endpoints support the screen's existing config, lead, enquiry, follow-up and lead outcome actions.

### Existing database models reused

This feature reuses the existing `SubscriptionPlan`, `SalesLead`, `SalesEnquiry`, and `SalesFollowUp` Prisma models in the supplied Prisma source. No new database model or migration is required specifically for pricing and contact CRM capture. The earlier AI daily quota additions are separate and still require a reviewed Prisma migration before they can be used.

### Backend route file installed by the PowerShell patch

`src/modules/sales/trader-world-sales.routes.ts`

The file exports two routers and uses dependency injection, so it does not guess your Prisma singleton or authentication middleware:

```ts
import { createPublicSalesRouter, createAdminSalesRouter } from "./modules/sales/trader-world-sales.routes";

// `prisma` is your existing generated PrismaClient instance.
// `requireAdmin` must authenticate the request and verify an admin role.
app.use("/api/public", createPublicSalesRouter(prisma));
app.use("/api/admin/sales", createAdminSalesRouter(prisma, requireAdmin));
```

Mount these after `express.json()` and before your not-found/error handlers. If your backend uses a central router rather than the Express app directly, mount both routers there. Do not expose the admin router without `requireAdmin`.

### Endpoint contracts

- `GET /api/public/subscriptions/plans` -> `{ plans: [...] }`, from enabled subscription plans only.
- `POST /api/public/contact` -> `{ success, leadId, enquiryId, message }`; request body: `{ name, email, subject, message, source }`.
- `GET /api/admin/sales/config` -> `{ leads, enquiries, followUps }`.
- `POST/PATCH /api/admin/sales/leads` and `/api/admin/sales/leads/:id`.
- `POST /api/admin/sales/leads/:id/outcome` with `{ action: "WON" | "LOST" | "REOPEN", reason }`.
- `POST/PATCH /api/admin/sales/enquiries` and `/api/admin/sales/enquiries/:id`.
- `POST/PATCH /api/admin/sales/follow-ups` and `/api/admin/sales/follow-ups/:id`.

The admin routes must remain protected. Add your server's standard public contact rate limiter and request logging to `POST /api/public/contact`; a frontend form alone is not anti-spam protection.

### Important integration boundary

The uploaded `src (5)(1).zip` and `src (6)(2).zip` were both the same Next.js user-frontend tree. The separate Express backend project source was not included in those uploads. Therefore the installer can copy the route module into the supplied backend folder, but it cannot safely modify your actual server entry point, Prisma singleton import, or admin-auth middleware binding without seeing that backend source. The two `app.use(...)` lines above are the exact route-registration step still required. Do not claim the endpoints are live until they are mounted and the backend has restarted successfully.

### Verification after mounting

1. Enable one plan in the admin subscription editor and confirm it appears from `GET /api/public/subscriptions/plans`.
2. Disable the same plan and confirm it disappears from the public pricing page after refresh.
3. Submit the user Contact form; verify a `SalesLead` and linked `SalesEnquiry` are created in the database.
4. Sign in as admin and open Sales & Leads; verify the enquiry appears and can be updated.
5. Confirm unauthenticated/non-admin calls to `/api/admin/sales/config` are rejected.
