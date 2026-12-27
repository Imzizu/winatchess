# Win at Chess

A responsive chess analysis and practice site with a Stockfish engine, screenshot position import, computer play, AI move explanations and a protected administration dashboard.

## Local build

Use Node.js 24 and npm.

```sh
npm ci
npm test
npm run build
```

The build writes the static site to `dist/`. Client assets are bundled in `payload/` with a SHA-256 manifest. After changing client files outside the build script's direct overrides, run `npm run pack` before building and commit the updated payload. The admin and account interface files are copied directly by the build.

## Vercel

Import this repository into the existing Win at Chess Vercel project. The included `vercel.json` configures the build and API routes. Production requires the following environment variables, stored in Vercel's environment settings:

- `OPENROUTER_API_KEY` for AI explanations
- `FIREBASE_SERVICE_ACCOUNT` for server-side Firebase access
- `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` and `ADMIN_SESSION_SECRET` for the admin dashboard
- `OPENROUTER_MODEL` optionally sets the initial model

Never commit credentials. The Firebase web configuration in `client/auth-config.js` contains public project identifiers. Firebase authentication and Firestore rules must be configured for the deployment.

## Administration

Visit `/admin`, sign in with the configured verified administrator account and enter the separate admin password. The server enforces a short-lived, signed, HttpOnly session. Credit reservations and administrative balance edits use server-side transactions. A request uses a credit when reserved, including if the model provider subsequently fails. Unlimited accounts retain their finite balance.

## Third-party notices

See `client/notices.txt` for Stockfish licensing and source links. Other bundled libraries retain their respective notices. Project code has no additional licence grant unless one is supplied separately.
