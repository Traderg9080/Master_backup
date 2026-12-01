TRADERWORLD AI — USER AUTHENTICATION PHASE 1 (ONE-CLICK INSTALLER)

INSTALL:
1. Download this ZIP.
2. Right-click the ZIP > Extract All. Extract it to Downloads (the default is fine).
3. Open the extracted folder and double-click INSTALL-USER-AUTH.bat.
4. The script searches drive E: for the TraderWorldAI backend by checking package.json name
   "traderworld-admin-backend", src/app.ts, and prisma/models/user.prisma.
5. It backs up touched files, installs the user auth module, mounts the user routes,
   adds the separate USER JWT middleware and rate limits, and runs the already-installed
   local Prisma CLI to regenerate Prisma Client.

NO npm install, no file picker, and no manual backend path entry.

DATABASE:
The script copies database/add-user-password-hash.sql to the backend database folder.
Back up PostgreSQL and apply that SQL once to the database referenced by the backend .env.
The SQL only adds User.passwordHash, backfills existing users with an empty string, then
removes the temporary default. Existing users must set a password before they can log in.
The installer does NOT execute database SQL automatically.

ENDPOINTS:
POST /api/user/auth/register
POST /api/user/auth/login
GET  /api/user/auth/me
POST /api/user/auth/logout

SECURITY:
- Existing global Helmet and API rate limiter remain in place.
- Separate USER role JWT verification and twai_user_token cookie.
- User login: AUTH_RATE_LIMIT_MAX (default 10) per 15 minutes.
- User registration: 5 per hour.
- Passwords hashed using bcryptjs cost factor 12.
- Admin routes and admin auth are preserved.
