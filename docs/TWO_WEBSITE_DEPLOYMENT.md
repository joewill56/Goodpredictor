# GOOD PREDICTOR — Two-Website Production Deployment Guide

## Architecture Overview
1. **Public Client Website (`goodpredictor.com`)**
   - Build command: `npm run build:client`
   - Output directory: `dist/`
   - Contains ZERO admin pages, admin navigation, provider secrets, or technical/internal labels.
2. **Private Admin Control Centre (`admin.goodpredictor.com`)**
   - Build command: `npm run build:admin`
   - Output directory: `dist-admin/`
   - Marked `noindex, nofollow, noarchive`.
   - Protected by **password + WebAuthn/Passkey trusted device registration**.
3. **Shared Backend Worker (`goodpredictor-api`)**
   - Entrypoint: `workers/index.ts`
   - D1 Database: `good-predictor-db` (binding: `DB`)
   - Worker URL: `https://goodpredictor-api.pajoeit-convert.workers.dev`

## 1. Apply Database Migration (`0003`)
Back up your remote D1 database first, then apply the additive migration:
```bash
npx wrangler d1 export good-predictor-db --remote --output=backup-pre-0003.sql
npx wrangler d1 migrations apply good-predictor-db --remote
```

## 2. Configure Cloudflare Worker Secrets
Never put secrets in `VITE_*` variables, source code, or GitHub. Set them directly on `goodpredictor-api`:
```bash
npx wrangler secret put DATA_PROVIDER_API_KEY
npx wrangler secret put THE_ODDS_API_KEY
npx wrangler secret put TOKEN_SIGNING_SECRET
npx wrangler secret put ADMIN_BOOTSTRAP_SECRET
npx wrangler secret put ADMIN_DEVICE_ENROLLMENT_CODE
npx wrangler secret put ADMIN_RECOVERY_CODE
```

## 3. Deploy the Worker API
```bash
npm run build:client
npx wrangler deploy
```

## 4. Deploy Both Cloudflare Pages Projects
### A. Public Client Project (`goodpredictor`)
- Build command: `npm run build:client`
- Output directory: `dist`
- Environment variable: `VITE_API_BASE_URL=https://goodpredictor-api.pajoeit-convert.workers.dev`
- Custom domain: `goodpredictor.com` (and `www.goodpredictor.com`)
- Temporary URL before domain setup: `https://goodpredictor.pages.dev`

### B. Private Admin Project (`goodpredictor-admin`)
- Build command: `npm run build:admin`
- Output directory: `dist-admin`
- Environment variable: `VITE_API_BASE_URL=https://goodpredictor-api.pajoeit-convert.workers.dev`
- Custom domain: `admin.goodpredictor.com`
- Temporary URL before domain setup: `https://goodpredictor-admin.pages.dev`

*(Optional)* Add Cloudflare Access (Zero Trust) in front of `admin.goodpredictor.com` for an extra perimeter layer.

## 5. First-Time Admin Device Enrollment
1. Open `https://admin.goodpredictor.com` (or `https://goodpredictor-admin.pages.dev`) over HTTPS.
2. Sign in with your existing admin username and password.
3. Because zero trusted devices are enrolled yet, the backend returns a **restricted enrollment-only token** (cannot access any admin data API).
4. Enter a friendly Device Name (e.g., `Owner iPhone`) and your `ADMIN_DEVICE_ENROLLMENT_CODE` secret.
5. Approve the browser Passkey / Face ID / Touch ID / Windows Hello prompt.
6. The public key is stored in `admin_devices`; your device now receives a revocable, device-bound session.

## 6. Lost-Phone / Replacement Device Recovery
1. On the new device, sign in with your admin username and password.
2. Click **"Lost your device? Register a replacement using recovery code"**.
3. Enter `ADMIN_RECOVERY_CODE` (or `ADMIN_DEVICE_ENROLLMENT_CODE`) and register the new passkey.
4. Immediately open **Devices & Security** and **Revoke** the lost device — this invalidates all of its active sessions on the next request.
