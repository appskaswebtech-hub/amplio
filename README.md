# PurchasePilot: post-purchase app for Shopify

An embedded Shopify app that covers everything that happens **after the customer pays**:

| Feature | Where it shows | Code |
|---|---|---|
| One-click post-purchase upsell | Between checkout and the thank-you page | `extensions/post-purchase-upsell` + `app/routes/api.post-purchase.*` |
| Survey, reward code, product picks | Thank-you page | `extensions/thank-you-widgets` + `app/routes/api.thank-you.tsx` |
| Thank-you upsell: tick add-ons and check out a new order with an auto discount | Thank-you page, order summary column | `extensions/thank-you-widgets/src/ThankYouUpsell.jsx` + `app/routes/api.thank-you-upsell.tsx` |
| Self-serve order editing (address, items, cancel) | Order status page (customer accounts) | `extensions/order-status-tools` + `app/routes/api.order-status.tsx` |
| Branded order tracking page | `https://<store>/apps/track` (app proxy) | `app/routes/proxy.tsx` |
| Admin: dashboard, offers, settings, analytics | Shopify admin (desktop + Shopify mobile app) | `app/routes/app.*` |

Stack: React Router 7, Shopify App Bridge, Polaris web components, Prisma (SQLite in dev), checkout & customer account UI extensions (Preact, API 2026-10).

---

## 1. Requirements

- Node.js 22.12 or newer
- A [Shopify Partner account](https://partners.shopify.com) and a **development store**
- Shopify CLI (`npm i -g @shopify/cli`)

## 2. Run it locally

```bash
npm install
npm run dev
```

The first `npm run dev`:
1. asks you to log in to your Partner account,
2. creates (or links) the app and fills `client_id` / URLs in `shopify.app.toml`,
3. starts a tunnel and prints a **preview URL**. Open it to install the app on your dev store.

Then point the extensions at the tunnel URL (shown in the CLI output as the app URL):

```bash
npm run set-app-url -- https://<your-tunnel>.trycloudflare.com
```

> The tunnel URL changes each time you restart `npm run dev` unless you use a fixed tunnel
> (`npm run dev -- --tunnel-url https://...:443`). Run `set-app-url` again when it changes.

## 3. One-time store / Partner setup

These need approval or a click in Shopify. The app code is already done.

1. **Post-purchase extensions:** Partner Dashboard → Apps → PurchasePilot → *API access* →
   request access to *Post-purchase extensions*. On a dev store you can test right away.
2. **Network access for checkout UI extensions:** same page → *Allow network access*.
3. **Protected customer data:** Partner Dashboard → *API access* → *Protected customer data access*.
   Select order and customer data (needed to read orders for editing and tracking).
4. **Add the blocks in the checkout editor:** Store admin → Settings → Checkout → *Customize*:
   - Thank you page → *Add app block* → **PurchasePilot thank-you**
   - Order status page → *Add app block* → **Order status tools**
5. **Customer accounts:** Settings → Customer accounts → use *new customer accounts*
   (order editing lives on the new order status page).
6. **Upsell in checkout:** Settings → Checkout → *Post-purchase page* → select **PurchasePilot**.

## 4. Testing

- **Upsell:** create an offer in the app, then place a test order (Bogus Gateway: card `1`).
  The offer page appears after payment. In dev you can also preview with the URL the CLI prints
  for the post-purchase extension.
- **Thank-you page / survey:** finish a test order. The block shows the survey, the reward and the picks.
- **Order editing:** open the order from the customer account (*Orders → order*) within the
  editing window and while it's unfulfilled.
- **Tracking:** visit `https://<store>.myshopify.com/apps/track`, then enter the order number and email.

## 5. Deploying to production

1. Host the app (Fly.io, Render, Railway, Heroku, a VPS, etc.). A `Dockerfile` is included.
2. Switch Prisma to Postgres/MySQL: in `prisma/schema.prisma` set `provider = "postgresql"` and
   `url = env("DATABASE_URL")`, then run `npx prisma migrate dev --name init` and commit the migration.
3. Set env vars on the host: `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES`,
   `DATABASE_URL`, `NODE_ENV=production`.
4. `npm run set-app-url -- https://your-production-url` and set `application_url` / redirect / app proxy URLs
   in `shopify.app.toml` to the same host.
5. `npm run deploy` to push the app config and extensions to Shopify.

## 6. How the pieces talk to each other

```
Checkout ──(post-purchase JWT)──▶ /api/post-purchase/offer          pick offer (DB) + live price
                                 /api/post-purchase/sign-changeset  sign "add product" changeset
                                 /api/post-purchase/event           view / accept / decline stats

Thank-you page ──(session token)──▶ /api/thank-you                  config, survey answers
Order status   ──(customer token)─▶ /api/order-status               edit window, address / qty / cancel
Storefront /apps/track ──(app proxy HMAC)──▶ /proxy                 tracking page (Liquid, uses theme)
```

Security notes:
- Upsell discounts are **signed on the server from the stored offer**. The browser can't change price or product.
- Order edits check that the order **belongs to the signed-in customer**, is unfulfilled and is still inside the editing window.
- Customer item edits can only **lower** quantities, so no extra payment is ever needed. Refund the difference from the order page.
- GDPR webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) are implemented.

## 7. Project map

```
app/
  routes/app._index.tsx            Dashboard (KPIs, setup guide, top offers, activity)
  routes/app.offers._index.tsx     Offer list (pause / delete)
  routes/app.offers.$id.tsx        Create / edit offer with live preview
  routes/app.thank-you.tsx         Upsell switch + thank-you widget settings
  routes/app.order-editing.tsx     Editing window, allowed actions, edit log
  routes/app.tracking.tsx          Tracking page settings + link
  routes/app.analytics.tsx         Offer performance + survey results
  routes/api.*                     Endpoints used by the extensions
  routes/proxy.tsx                 Storefront tracking page
  lib/                             Order editing, post-purchase JWT, product helpers
  models/                          Prisma data access (settings, offers, analytics)
extensions/
  post-purchase-upsell/            checkout_post_purchase (React)
  thank-you-widgets/               purchase.thank-you.block.render (Preact)
  order-status-tools/              customer-account.order-status.block.render (Preact)
prisma/schema.prisma               Session, ShopSettings, Offer, OfferEvent, SurveyResponse, OrderEditLog
```

## 8. Ideas for later

- Email / WhatsApp / SMS shipping notifications
- Variant swap (size / color) in order editing
- A/B testing offers, multiple offers in a funnel
- Billing plans with the Shopify Billing API (`shopify.server.ts` → `billing`)
