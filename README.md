# TraderWorldAI Admin Backend — TypeScript + Prisma (Phase 3)

This package replaces the earlier JavaScript bootstrap with a TypeScript backend foundation. It includes the relational Prisma schema mapped from the uploaded admin frontend service contracts, Neon PostgreSQL configuration, Zod validation, Express security middleware, JWT/cookie admin auth, generic audit-logged record endpoints, and S3-compatible uploads.

## Stack

- Node.js 22 LTS recommended, TypeScript 5.9, Express 5
- Neon PostgreSQL through Prisma 6.19
- Zod request validation
- Helmet, CORS, express-rate-limit
- JWT + bcryptjs for the bootstrap administrator
- AWS SDK v3 for S3-compatible object storage

## Install locally

```powershell
npm install
Copy-Item .env.example .env
```

Edit `.env`. Set `DATABASE_URL` to your Neon PostgreSQL connection. For Prisma schema migrations, a direct (non-pooler) Neon connection is generally preferred. Keep `sslmode=require`.

Create the admin password hash:

```powershell
node -e "import('bcryptjs').then(async b => console.log(await b.hash('YOUR_STRONG_PASSWORD', 12)))"
```

Put the result in `ADMIN_PASSWORD_HASH`; use a random `JWT_SECRET` of at least 32 characters. Do not commit `.env`.

## Validate, generate and migrate

```powershell
npm run prisma:format
npm run prisma:validate
npm run prisma:generate
npx prisma migrate dev --name init_traderworld_admin
```

Do not run a migration against a shared or production Neon database until you have checked for existing tables and reviewed the SQL migration. Take a backup first. The schema maps `User` to the existing `users` table name; verify that this is compatible with your user application database before applying migrations.

## Build and run

```powershell
npm run typecheck
npm run build
npm run dev
```

Health: `GET http://localhost:9291/health`

## Auth API

- `POST /api/auth/login` body `{ "email": "admin@example.com", "password": "..." }`
- `GET /api/auth/me`
- `POST /api/auth/logout`

Login returns a bearer token and sets an HttpOnly cookie. Use `Authorization: Bearer <accessToken>` for API requests or keep credentials enabled to use the cookie.

## Generic admin records API

All routes require admin authentication:

- `GET /api/admin/records/:module?page=1&pageSize=20&search=`
- `GET /api/admin/records/:module/:id`
- `POST /api/admin/records/:module`
- `PATCH /api/admin/records/:module/:id`
- `DELETE /api/admin/records/:module/:id`

The Prisma schema has dedicated relational models for Users, Brokers, Prop Firms, AI provider/model/prompt/tool settings and usage, Subscription plans and requests, Crypto wallets/payments, Credit wallets/transactions/rules/settings, Market Data providers/instruments/sources, Knowledge Base items/FAQs, Sales CRM, Trader Passports, Passport Builder submissions, and admin audit records.

## S3-compatible storage

The environment keys match the existing `.env` setup: `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_BUCKET`, and optional `S3_PUBLIC_BASE_URL`.

- `POST /api/admin/brokers/uploads` with multipart field `logo`
- `POST /api/admin/uploads/:folder` with multipart field `file`; allowed folders: `payment-proofs`, `knowledge-base`, `prop-firm-logos`, `passport-fields`

Allowed MIME types: PNG, JPEG, WebP, SVG, PDF, DOCX, TXT, Markdown. Maximum upload is 25 MB. If S3 credentials are absent, upload endpoints return 503.

## Important integration boundary

This TypeScript ZIP is the secure backend foundation plus Prisma domain schema. It does **not** yet implement all the bespoke frontend service routes (for example `/admin/brokers`, `/admin/subscriptions/config`, `/admin/market-data/config`, reports aggregation, provider connectivity tests, credit adjustment workflows, or payment approval workflows). The generic records API is for testing the foundation and is not a drop-in substitute for those module APIs. Implement and test those route adapters before switching the frontend off mock mode.
