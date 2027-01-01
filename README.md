# OneTap — pilot build

**Do not put this on the internet yet.** In test mode the sign-in code appears on screen, so anyone could sign in as anyone.

To put it on a VPS, follow `DEPLOY.md`.

## Run it on your computer
1. Install Node.js 24 (nodejs.org).
2. Install PostgreSQL 16 (postgresql.org/download). Remember the password you set.
3. Create a database named `onetap` (in pgAdmin: right-click Databases, Create).
4. Copy `.env.example` to `.env`. Fill in the password, a long random JWT_SECRET and your mobile number as ADMIN_PHONE.
5. In the project folder run `npm start`. No `npm install` is needed.

| Screen | Address |
|---|---|
| Shop and cashier | http://localhost:3000 |
| Customer | http://localhost:3000/customer |
| Super admin | http://localhost:3000/admin |

Run all tests (Linux or WSL, normal user): `./scripts/test.sh`

## Working
- Shop: register, customers, segments, CSV export of opted-in customers, billing, receipts, points, coupons, refunds, rules, staff, branches, reports
- Customer: points per shop, history, coupons, stop offers, feedback, delete details
- Admin: list, verify, suspend, restore businesses
- Safety: one business cannot see another, points history cannot be edited, repeated bills are saved once

## Test mode only (connect later in `backend/src/messaging.ts`)
- SMS sign-in codes and WhatsApp messages: nothing is sent
- Payments are recorded by staff; no gateway checks them

## Not built
- Native Flutter scanner app (`android/` is a simple wrapper of the shop screen, built by GitHub Actions; print and CSV export do not work inside it), QR codes and scanning
- Payment gateway and webhooks, subscription billing and plan limits, Google and Apple Wallet
- Automation builder, scheduled birthday and inactive messages
- Tiers, stamps and referrals in billing (stamp calculation exists), point expiry, reward catalogue
- Support tickets, fraud monitoring, system logs screen, customer editing and profile screen
- Charts, offline drafts, PWA offline support and icons, field encryption, backups, monitoring

## Differences from your specification
Built with plain Node.js and HTML instead of NestJS, Prisma, Next.js, Redis and BullMQ, because those could not be installed.
The database design carries over. Before hosting: replace `backend/src/db.ts` with the `pg` package (no TLS today).

## API
Routes are listed in `backend/src/app.ts` under `/api`. Send the token from `/api/login` in the `x-token` header.
