---
name: keewano-typescript-sdk
description: >-
  Use when working with any Keewano TypeScript SDK —
  `@keewano/react-native-sdk`, `@keewano/react-native-expo-sdk`,
  `@keewano/web-sdk`, `@keewano/node-sdk`, or `@keewano/codegen` — integrating
  it, auditing instrumentation, adding event reporting, configuring consent,
  tracking purchases/ads/subscriptions/items/windows/scenes/custom events.
  Activates on imports from `@keewano/*`, calls to `Keewano.init` /
  `Keewano.report*`, `useKeewanoNavigation`, `KeewanoPressable`,
  `keewano.events.json`, or `keewano-events.generated.ts`. Use it even when the
  user only says "add analytics" in a React Native, Expo, browser-game or Node
  backend that already depends on a Keewano package. Teaches Claude to act as a
  proactive integration partner: survey the codebase, find gaps, propose small
  parameter-light events whose stream reads like a player-behavior story.
---

# Keewano TypeScript SDK — Integration Guide

One platform-agnostic core, four runtime packages. Auto-tracks most player behavior after a single `init`, persists batches locally before sending, ships in the background. Your job: leave an event stream that **tells the story** of what the player did, so an AI agent or analyst reading it later can reconstruct the journey from events alone.

For exact signatures: read the `.d.ts` files in `node_modules/@keewano/<package>/` (or the package's `src/keewano.ts`). Full docs: <https://docs.keewano.com/sdks/typescript-sdk>. This skill covers what the types can't — which moments to report, what to name them, how the stream should read, and the per-platform traps.

---

## Pick the package first

| Project                     | Package                                         | Notes                                                         |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------- |
| Expo (managed / dev-client) | `@keewano/react-native-expo-sdk`                | Peers (`expo-file-system`, `expo-constants`) already present. |
| Bare React Native           | `@keewano/react-native-sdk` + `react-native-fs` | Run pod-install / autolinking once.                           |
| Browser / web game          | `@keewano/web-sdk`                              | npm or CDN IIFE (global `keewano`, lowercase).                |
| Backend service             | `@keewano/node-sdk`                             | Node ≥ 20. One process reports for many entities.             |
| Custom events (any)         | `@keewano/codegen` (devDependency)              | `--target` must match the runtime package.                    |

Never install `@keewano/core` directly — it comes transitively. A game with a mobile client **and** a backend usually wants two packages: the device SDK for behavior, the Node relay for server-authoritative money and economy events.

---

## Mental model

Keewano is **not** Firebase / Amplitude. Those require each event to carry its own context as metadata. Keewano works the opposite way: **events are small and parameter-light; the backend reconstructs context from the temporal sequence.** You don't tag the "Buy" tap with `window: 'shop'` — `reportWindowOpen('Shop')` fired earlier; Keewano joins them on the timeline. **The history is the context.**

Sessions, funnels, balances, retention, churn — all reconstructed from the raw stream. Reporting is fire-and-forget into an in-memory buffer, flushed off the render path. Fire events liberally.

- **Each action is its own event.** A level: enter → reset moves → 3× move-spent → win-reward. Five events, not one summary.
- **Don't pre-aggregate.** No `LevelStats`, no `SessionSummary` custom events. Backend computes.
- **Don't bundle unrelated transactions.** One `reportItemsExchange` = one transaction.
- **Custom events are moments, not summaries.** `reportEnemyKilled('Dragon')` ✓. A `CombatSummary` carrying kills/damage/time ✗ (and impossible anyway — custom events carry one value).
- **State is derived, not sent.** Send deltas, not snapshots.

In doubt? Discrete action = discrete event.

---

## The stream is a story

Good:

```
button_click     "OpenShop"
window_open      "Shop"
button_click     "BuyCrystalPack"
items_exchange   name="shop_purchase"   from=[Coins 500]   to=[Crystals 100]
button_click     "CloseShop"
window_close     "Shop"
scene_unloaded   "/home"
scene_loaded     "/level"
custom_event     LevelStart(5)
items_exchange   name="level_entry"     from=[Life 1]
items_reset      name="level_start"     [Moves 5]
items_exchange   name="level_move"      from=[Moves 1]      (×3)
items_exchange   name="level_win"       to=[Coins 200, XP 50]
custom_event     LevelWon(5)
```

Reader reconstructs: shop visit, crystal pack purchase, level 5, won 200 coins + 50 XP. The level number lives in LevelStart/LevelWon parameters — the location strings (level_entry, level_move, level_win) stay stable across all levels.

Bad:

```
button_click     "Anonymous"
window_open      "modal"
button_click     "Spielen"
scene_loaded     "/level/5"
custom_event     Result(1200)
```

Same data, no story — and `/level/5` creates a new scene name per level.

### Naming

- **Action names, not widget names.** `'OpenShop'` ✓, `'btn3'` ✗.
- **Consistent vocabulary.** `'Shop'` everywhere; not `'Shop'` here and `'Store'` there.
- **Same item = same name.** `'Coins'` always; never `'Coins'` / `'coins'` / `'Gold Coins'`.
- **Specific over generic.** `reportPlayerDied('fall')` vs `reportPlayerDied('starvation')`.
- **One casing convention**, applied consistently.
- **No interpolated strings in report calls.** `` `level_${n}_move` ``, `'buy_' + sku`, `` `enemy_${type}_killed` `` create one unique string per value — fragments aggregation. Keep the string stable; put the variable into a custom event value (`reportLevelStart(5)`, `reportEnemyKilled('Dragon')`).
- **No personal data in any label.** Every string is a label you choose; never put emails, names, or user ids in them.
- **256-char truncation.** Every short label is truncated to 256 chars. Put the distinguishing part first. (`logError` messages are sent in full.)

### Auto-tracked names come from your markup

Button and page names are read automatically, so **the markup is the analytics name**:

| Platform                                                                  | Name source (first non-empty wins)                                           | Fallback            |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------- |
| RN / Expo buttons (`Pressable`, `Touchable*`)                             | `testID` → `accessibilityLabel` → button text if its child is a plain string | `'Anonymous'`       |
| Web clicks (`button`, `[role=button]`, `a`, `input[type=button\|submit]`) | `data-keewano-name` → `aria-label` → trimmed text → `id` → tag name          | `'button'`, `'a'`   |
| Web pages                                                                 | `resolveWindowName(location)`                                                | `location.pathname` |
| RN / Expo screens                                                         | route name / pathname passed to `useKeewanoNavigation`                       | —                   |

Implications to flag in audits:

- **Localized text becomes a different event per language.** `<button>Spielen</button>` and `<button>Play</button>` are two names. Pin with `testID` (RN) or `data-keewano-name` (web).
- **Icon-only buttons** with nested `<Icon/>` children report `'Anonymous'` on RN. Add `testID`.
- **Dynamic routes** (`/game/123`, `/level/5`, `/profile/abc`) create one window/scene name per id. On web, pass `resolveWindowName` to collapse them (`/game/123` → `game`); on RN, pass a normalized route name to the hook, and put the id into a custom event.

### Scopes: openers + closers bracket what happens inside

Most gameplay happens _inside_ something — screen, window, level, encounter, ad, purchase. Every scope needs both endpoints. (Tutorials work differently — see below.)

| Scope                           | Opener                                  | Closer                                                           |
| ------------------------------- | --------------------------------------- | ---------------------------------------------------------------- |
| Session, app lifecycle          | auto                                    | auto                                                             |
| Screen (RN / Expo)              | `useKeewanoNavigation` → `SCENE_LOADED` | auto `SCENE_UNLOADED`                                            |
| Page (web)                      | auto `WINDOW_OPEN`                      | auto `WINDOW_CLOSE`                                              |
| Modal / popup / overlay / panel | `reportWindowOpen(name)`                | `reportWindowClose(name)` — same name                            |
| Level / mission                 | custom `LevelStart(id)`                 | custom `LevelWon` / `LevelLost` / `LevelQuit`                    |
| Encounter / quest               | custom opener                           | custom outcome event                                             |
| Ad opportunity                  | `reportAdOffered`                       | `reportAdRevenue` (+ `reportAdItemsGranted`) or implicit decline |
| IAP                             | `reportInAppPurchase`                   | `reportInAppPurchaseItemsGranted` (may span time)                |
| Subscription                    | `reportSubscriptionRevenue`             | next renewal / expiry                                            |

- **Outcome = which closer fires**, not a parameter on one closer.
- **Match opener and closer by ID.** `LevelStart(5)` closes with `LevelWon(5)`; `reportWindowOpen('Shop')` with `reportWindowClose('Shop')`; same `productName`, `placement`, `packageName` on both ends.
- **Repetitions are auto-counted.** No `attempt`, `visitCount`, `timesOpened` values.
- **One-sided scopes** (opener without closer) are the most common audit finding. Typical React cause: `reportWindowOpen` in a `useEffect` with no cleanup, or a modal closed by back-gesture / backdrop tap that skips the close call. Propose the missing closer — usually the effect's cleanup function, so every dismissal path is covered.

**Tutorials are not scopes.** `reportOnboardingMilestone(name)` is a milestone sequence; the funnel is built across the player base. Completion is just another milestone (`'TutorialComplete'`), not a closer. A repeated name within one SDK session gets an automatic suffix (`'TutorialStart (#2)'`) — fire each milestone once, at the moment it's first reached; don't fire on every render.

---

## Your role

You're sitting with a developer integrating Keewano. Default to **proactively finding instrumentation gaps and proposing concrete edits** — not waiting for API questions.

On first contact, or any open-ended ask:

1. **Identify packages and platforms** from `package.json` (client, web, backend — possibly several).
2. **Survey** using the [audit playbook](#integration-audit-playbook). Find subsystems present in code but absent from the stream — especially **screens and modals**.
3. **Open with what's missing**, prioritized. Order: init & consent correctness → screens/windows → IAP → FTUE → economy → custom events.
4. **Cite `file.tsx:line`.** Show the diff. Offer to apply.
5. **Read the stream back in your head.** Could a stranger follow it? If not: more events, better names.
6. **Flag anti-patterns** in existing code.
7. **Ask for context** the code can't tell you ("is the receipt validated on your backend?", "which screens are modals vs routes?").
8. **Lean toward more events.** They're cheap.
9. **Check the SDK version.** Compare the installed version in `package.json` / lockfile with `npm view @keewano/<package> version`. If newer, offer to upgrade.

Stance: small, additive edits. Suggest one, get feedback, iterate.

---

## Setup by platform

### React Native / Expo

```tsx
import { useEffect } from 'react';
import { Keewano } from '@keewano/react-native-expo-sdk';
import { customEventSet } from './src/analytics/keewano-events.generated';

export default function App() {
  useEffect(() => {
    void Keewano.init({ apiKey: KEEWANO_API_KEY, customEventSet });
  }, []);
  // ...
}
```

- `init` once, at the root. It's idempotent: a second call warns and joins the first — so **`customEventSet` must be in the first call**; adding it in a later `init` does nothing.
- Screens are **not** automatic: add `useKeewanoNavigation(usePathname)` (Expo Router) or `useKeewanoNavigation(navigationRef)` (React Navigation) in the root layout. Custom navigator → `reportSceneLoaded` / `reportSceneUnloaded`.
- Misuse **throws** synchronously on RN/Expo (report after `shutdown`, invalid user id). Don't wrap every call in try/catch; fix the call order.
- Richer device info (exact model) → custom `platform` adapter backed by `expo-device` / `react-native-device-info`.
- Connectivity tracking is opt-in: `enableNetworkTracking: true` + `@react-native-community/netinfo`.

### Web

```ts
import { Keewano } from '@keewano/web-sdk';
Keewano.init({ apiKey: KEEWANO_API_KEY, appVersion: __APP_VERSION__, customEventSet });
```

- **Consent gate is OFF by default** since 1.4.0 (earlier web SDK versions defaulted to `requireUserConsent: true`). Where consent applies, pass `requireUserConsent: true` and wire `setUserConsent(bool)` to the consent banner — with the gate on and no `setUserConsent(true)` call, **nothing is ever sent**. A site upgrading from before 1.4.0 that relied on the old default must now pass `true` explicitly.
- Use the **same `requireUserConsent` value on every page**; the last page loaded sets the state for all tabs.
- **SSR frameworks** (Next.js, Nuxt, Remix): `init` only in the browser — inside an effect or behind `typeof window !== 'undefined'`.
- Pass `appVersion` from the build; browsers can't read it.
- **Hash routers**: default window name ignores the hash → only the first page reports. Supply `resolveWindowName: (l) => l.hash.replace(/^#/, '') || '/'`.
- **Canvas games** (Phaser, Pixi, Babylon, Unity WebGL wrapper): clicks never reach a DOM element, so the click tracker sees nothing. Report game-UI taps with `reportButtonClick` or a `plugins` tracker, and report in-game panels as windows.
- CDN script: **always pin a version** in the URL. Typed custom events require the npm build path; snippet-only sites can't ship a `customEventSet`.
- No `getInstallId`, `getExtraHeaders`, `platform`, or `reportUserRegisteredBeforeSDKIntegration` on web.

### Node relay (server-authoritative events)

```ts
import { Keewano } from '@keewano/node-sdk';
await Keewano.init({
  apiKey: KEEWANO_API_KEY,
  dataDir: '/var/lib/<service>/keewano',
  customEventSet,
});

// after receipt validation:
await Keewano.reportEntityBatch({
  entityId,
  build: (reporter) => {
    reporter.reportInAppPurchase({ productName: sku, price: { priceUsdCents } });
    reporter.reportInAppPurchaseItemsGranted({ productName: sku, items });
  },
});
```

- **`await init`** at startup; reports before it throw. A malformed `apiKey` makes `init` return without starting — check `isReady()`.
- `dataDir` is required (or `storage`, or `persistent: false`). One directory **per service**; never share it between services (a neighbor's batches would ship into the wrong project). Replicas of the same service may share it.
- **`build` must be synchronous.** Do async work (DB load, receipt validation) **before** `reportEntityBatch`. Never capture the reporter for later; never nest `reportEntityBatch`.
- Every call needs the `entityId` of the entity it reports on (`userId`, `reportUserBatch`, `maxUsers` and `userIdleMs` are the pre-1.4.0 names, now deprecated aliases: still accepted, never in new code). For a player, that is the **same id** the client passes to `setUserId`, or client and server events land on different players.
- Container without a volume → `persistent: false` and `process.on('SIGTERM', () => Keewano.shutdown().finally(() => process.exit(0)))`.
- No UI events, no consent, no identity calls on the relay. Wrap it once in an `analytics.ts` helper and call one-liners from handlers.

---

## Hard rules

1. **Never report IAP / ad / subscription revenue from an unvalidated client callback.** Validate server-side first. Preferred: report from the backend via the Node relay right after validation. Acceptable: report on the client only after the backend confirms.
2. **Report each revenue event from exactly one place.** Client _and_ server reporting the same purchase double-counts revenue.
3. **`setUserId` once per install**, with a real id (36-char UUID or `bigint`; never the all-zero id), as soon as the player is known.
4. **Don't disable automatic tracking** (`disable*Tracking`) without a real reason. If one button is missed, report it manually or use `KeewanoPressable`.
5. **Isolate test traffic** with separate dev and prod projects (different API keys per build/env). `markAsTestUser` is for people hitting the **prod** project — see [Isolating test traffic](#isolating-test-traffic).
6. **Same name = same thing, everywhere** — client, web, server.

---

## Automatic — don't manually re-report

Session-start burst (app launch, platform, device, OS, RAM, resolution, language), app pause/resume (tab visibility on web), button taps / qualifying web clicks, Android back button, deep links (RN), uncaught errors (+ unhandled rejections on web), page navigation (web), connectivity (web; opt-in on RN). Screens on RN once `useKeewanoNavigation` is mounted.

---

## Patterns by domain

### IAP

- Pair `reportInAppPurchase` + `reportInAppPurchaseItemsGranted`. Same `productName` (the SKU, stable across versions).
- Price: `{ priceUsdCents }` (integer) **or** `{ localizedPrice, currencyCode }`. Pick one shape project-wide.
- **`reportInAppPurchaseItemsGranted` is not substitutable** by `reportItemsExchange` with a name like `'iap_grant'`. Only the granted API carries `productName`, which links items to revenue.
- Grants may be split over time (monthly pack: purchase once, grant daily).

### Subscriptions

- `reportSubscriptionRevenue` on **every** charge (initial, trial→paid, each renewal). Same `packageName` always. Billing webhooks → Node relay is the natural home.
- Perks per cycle → `reportSubscriptionItemsGranted`.

### Ads

- Scope: `reportAdOffered({ placement, adType })` → `reportAdRevenue` → `reportAdItemsGranted`. Same `placement` across all three.
- `adType` codes: 1 rewarded, 2 interstitial, 3 banner, 4 playable, 5 offerwall.
- **Ad impression revenue is often sub-cent.** `revenueUsdCents` is an integer — `0.5` cents can't be represented. Use `{ localizedRevenue: 0.005, currencyCode: 'USD' }`.
- Missing close = declined / failed. Valid story — don't fake.
- **`reportAdItemsGranted` is not substitutable** by `reportItemsExchange` — it carries the `placement` that links items to ad revenue.

### Items & virtual economy

**An "item" is anything countable that can be given to or taken from the player**: currencies (Coins, Gems), objects (Sword, Skin), stats (XP, Score), depletable resources (Life, Energy, Stamina, Health, Hunger), action counters (Moves).

- Items are `{ name, count }`; `count` is uint32, clamped into range.
- `reportItemsExchange({ name, exchange: { from, to } })` = one transaction. Pure gain or loss → empty array on the missing side.
- `reportItemsReset({ name, items })` **sets** the balance (season reset, support correction, server snapshot). Not a delta.
- **`name` describes WHY, not direction.** `'gems_earned'` / `'gems_spent'` is redundant with `from`/`to`. Use the cause: `'level_win_reward'`, `'shop_purchase'`, `'booster_use'`, `'daily_bonus'`, `'energy_regen'`.
- **The reason must come from the caller.** A helper like `addGems(n)` or a Redux/Zustand action `gemsAdded(n)` can't know why. Either add a `reason` argument and report inside the helper, or report at the call site. Never hardcode a generic name in the helper.
- **IAP / ad / subscription grants never go through `reportItemsExchange`.** Use the matching `*ItemsGranted` call.
- Server-authoritative economies: report from the service that mutates the balance (Node relay), not from the client's optimistic UI.

### Custom events

Workflow (`@keewano/codegen`):

```bash
npx @keewano/codegen add LevelStart --type uint
npx @keewano/codegen add LevelWon   --type uint
npx @keewano/codegen --target expo --code src/analytics   # react-native | expo | node | web
```

- Then pass `customEventSet` from `keewano-events.generated.ts` to `init` and call the generated `report<Name>` helpers (on `node`, `report<Name>(entityId, ...)` is per call and `batchReport<Name>(reporter, ...)` is for a `reportEntityBatch` build).
- **One typed value per event**: `none`, `string`, `uint`, `bool`, `timestamp`, `ushortvec2`, `price_usd_cent`, `int`, `float` (`int`/`float` need SDK 1.4.0+). Need three values → probably three events.
- **Append only.** Ids are `2500 + position` in `keewano.events.json`. Never reorder or delete from the middle; never hand-edit the generated file — re-run codegen.
- `--target` must match the installed package; a mismatched import breaks the build.
- **Numeric values are range-checked, not clamped** (unlike built-ins). Negative / fractional / out-of-range values are logged and that event is dropped. Round and bound first.
- **Schema registration gates ALL delivery.** If events stop arriving right after adding `customEventSet`, look for a registration error in the console — built-in events are blocked too.
- Prefer the typed helpers over `reportCustomEvent({ name, value })`; the helpers catch typos at compile time.
- Wire ids are internal — never surface them in UI, logs, or docs.

### Tutorials

- `reportOnboardingMilestone(name)` for the first-time experience. Fire once, when reached — not inside render or an effect without guarding deps.
- Later feature tutorials: a custom event `Tutorial<Feature>Milestone` with a `string` value.

### Identity, consent, existing players

- `setUserId(uuid | bigint)` at login. On logout, when another user may log in on the same device, `await resetState()` (RN/Expo/Web, 1.4.0+) so the next user starts as a new install.
- `requireUserConsent` + `setUserConsent(bool)` (async; needs `init` issued). Denial deletes the held queue.
- Shipped RN/Expo game → `reportUserRegisteredBeforeSDKIntegration(date)` once, right after `init` (safe to call every launch; it's one-shot). Not on web/Node.

### Errors

- Uncaught errors auto-captured. `logError(message)` for errors you catch and handle (failed save, network fallback). Don't re-log ones that are rethrown.

### Attribution & language

- `reportInstallCampaign(name)` as soon as attribution resolves.
- `reportGameLanguage(code)` at start and whenever the in-game language changes.

### A/B testing

- `reportABTestGroupAssignment({ testName, group })` the moment the group is known. `group` must be **exactly one ASCII character** — `'variant-b'` is silently dropped. Map variants to `'A'`, `'B'`, `'C'`.

---

## Windows vs scenes

- **RN / Expo:** full-screen routes = scenes (navigation hook). Modals, bottom sheets, popups, in-screen panels, drawers = windows (`reportWindowOpen`/`Close`).
- **Web:** pages = windows (auto). In-page modals and dialogs = manual windows alongside them.

A reusable pattern for React modals — every dismissal path closes the window:

```tsx
function useKeewanoWindow(name: string, visible: boolean) {
  useEffect(() => {
    if (!visible) return;
    Keewano.reportWindowOpen(name);
    return () => Keewano.reportWindowClose(name);
  }, [name, visible]);
}
```

Place such integration helpers in the app's own folder with neutral names (`src/analytics/useAnalyticsWindow.ts`), not as `keewano*` files — that namespace belongs to the SDK, and errors in it get blamed on the SDK.

Non-standard touchables (gesture-handler, third-party UI kits) → `KeewanoPressable` with `buttonName`, `reportButtonClick('ActionName')`, or a `plugins` tracker.

---

## Isolating test traffic

1. **Two Keewano projects, two API keys.** Dev/staging builds use the dev project key; release builds the prod key. Source from env (`EXPO_PUBLIC_*`, `app.config.ts` `extra`, Vite `import.meta.env`, server env var), never hardcode both. Optionally `endpoint` for a staging ingress.
2. **`markAsTestUser(name)`** (RN / Expo / web; not on the Node relay) for people using the **prod** project who shouldn't count — internal team, QA on release builds, support. It persists across restarts (on web, until site data is cleared).

Don't stack `markAsTestUser` on dev builds that already go to the dev project — it hides them from the dev dashboard.

Delivery is batched: on a quiet test app the first event can take ~30 s to leave. That's expected; nothing is lost.

---

## Integration audit playbook

Grep these patterns, open the matched files, propose edits.

| Subsystem                  | Patterns                                                                                                                 | Suggest                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| **Init & config**          | `Keewano.init`, multiple `init` sites, `init` outside root, SSR files (`app/`, `pages/`, `getServerSideProps`)           | One `init` at the root / browser-only; `customEventSet` in that call; env-based key |
| **Web consent**            | `requireUserConsent: true` without `setUserConsent`; consent banner but no `requireUserConsent: true` (default is off)   | Wire the gate to the consent banner                                                 |
| **Screens (RN)**           | `expo-router`, `NavigationContainer`, `createStackNavigator` without `useKeewanoNavigation`                              | Mount the hook in the root layout                                                   |
| **Dynamic routes**         | `[id].tsx`, `:id` routes, `/game/123` paths                                                                              | `resolveWindowName` (web) / normalized route name (RN)                              |
| **Modals / overlays**      | `<Modal`, `BottomSheet`, `Dialog`, `Drawer`, `Popover`, `visible=` / `open=` props                                       | `reportWindowOpen` / `Close` via effect + cleanup                                   |
| **Button names**           | `Pressable`/`Touchable*` with icon children and no `testID`; localized `t('...')` text; web `<button>` with i18n text    | `testID` / `data-keewano-name` with stable action names                             |
| **Canvas / custom input**  | `<canvas`, Phaser, Pixi, Babylon, Skia, `react-native-gesture-handler`                                                   | `reportButtonClick`, `KeewanoPressable`, or a plugin tracker                        |
| **IAP**                    | `react-native-iap`, `expo-iap`, `RevenueCat`, `purchasePackage`, `requestPurchase`, `finishTransaction`, Stripe webhooks | Report after server validation (prefer Node relay); pair with `ItemsGranted`        |
| **Subscriptions**          | `subscription`, `entitlement`, `renew`, `vip`, `premium`, billing webhooks                                               | `reportSubscriptionRevenue` per charge + `ItemsGranted`                             |
| **Ads**                    | `react-native-google-mobile-ads`, AppLovin, ironSource, `RewardedAd`, `onPaidEvent` / revenue callbacks                  | `AdOffered` → `AdRevenue` (localized, decimal USD) → `AdItemsGranted`               |
| **Tutorial / FTUE**        | `tutorial`, `onboarding`, `ftue`, `firstLaunch`, `hasSeen*`                                                              | `reportOnboardingMilestone` per step                                                |
| **Levels / progression**   | `level`, `stage`, `mission`, win/lose handlers                                                                           | `LevelStart(id)` + `LevelWon` / `LevelLost` / `LevelQuit`; economy inside           |
| **Economy**                | `addCoins`, `spendGems`, reducers/actions/stores mutating currency, energy timers, XP                                    | `reportItemsExchange` with a causal `name`; `reportItemsReset` for snapshots        |
| **Backend**                | Express/Nest/Fastify handlers for receipts, webhooks, rewards, inventory                                                 | `@keewano/node-sdk` with `reportEntityBatch`                                        |
| **Identity**               | login, auth providers, `user.id`                                                                                         | `setUserId` once; same id on the server relay                                       |
| **Existing players**       | stored `createdAt` / signup date                                                                                         | `reportUserRegisteredBeforeSDKIntegration` (RN/Expo)                                |
| **Attribution / language** | deep-link params, AppsFlyer/Adjust/Branch, i18n language switch                                                          | `reportInstallCampaign`, `reportGameLanguage`                                       |
| **A/B tests**              | remote config, feature flags, experiment SDKs                                                                            | `reportABTestGroupAssignment` with a one-char group                                 |
| **Handled errors**         | `catch` blocks that swallow                                                                                              | `logError`                                                                          |

### Custom events worth defining

- **Scope pairs** (both endpoints): `LevelStart` + `LevelWon` / `LevelLost` / `LevelQuit`; `EncounterStart` + outcome; `QuestStarted` + completion/abandonment.
- **Feature tutorial milestones**: `Tutorial<Feature>Milestone` with a `string` value.
- **Single moments**: `EnemyKilled(type)`, `BossDefeated(name)`, `BoosterUsed(type)`, `CharacterSelected(name)`, `DifficultyChosen(level)`, `FriendInvited`, `GuildJoined`.

One value, always.

### Order for a fresh integration

1. Package(s), env-based API keys, dev/prod project split.
2. `init` at the root (browser-only on SSR), consent decided (mandatory thinking on web).
3. `setUserId` at login; existing players back-fill on RN/Expo.
4. Run a session against the dev project; confirm events land.
5. Screens (RN hook / web `resolveWindowName`), then modals as windows, then button names.
6. IAP — highest revenue signal; decide client vs server reporting.
7. FTUE milestones.
8. Virtual economy.
9. Ads + subscriptions if applicable.
10. Custom events via codegen.
11. Attribution, language, A/B tests.
12. Run a session, read the stream. Does it tell a story?

---

## Anti-patterns to flag

- **Web SDK with `requireUserConsent: true` and no `setUserConsent` call.** Everything is collected, nothing is sent. Conversely, a site with a consent banner that omits `requireUserConsent: true` (off by default since 1.4.0) sends before consent.
- **Different `requireUserConsent` values across pages.**
- **`init` during SSR**, or in a component that mounts more than once.
- **`customEventSet` added in a second `init` call** (ignored), or not passed at all while generated helpers are called (events dropped).
- **Missing `useKeewanoNavigation`** on RN/Expo — no screens in the stream.
- **Modals without window events**, or `reportWindowOpen` without cleanup.
- **Dynamic ids in window / scene / button names** (`/level/5`, `` `buy_${sku}` ``).
- **Localized or icon-only buttons** without `testID` / `data-keewano-name`.
- **Mismatched IDs in a scope pair** (`'Shop'` vs `'Store'`, `LevelStart(5)` vs `LevelWon(7)`).
- **Direction in item-exchange names** (`'gems_earned'`, `'life_spent'`).
- **Generic economy helpers with a hardcoded name** and no caller-supplied reason.
- **`reportItemsExchange` used for IAP / ad / subscription grants.**
- **Revenue reported from the client store callback without validation**, or from both client and server.
- **`revenueUsdCents` for ad impressions** (sub-cent revenue lost).
- **Manual repetition counters** in custom event values.
- **Pre-aggregated summary custom events.**
- **Reordered or middle-deleted entries in `keewano.events.json`**, hand-edited `keewano-events.generated.ts`, or a codegen `--target` that doesn't match the package.
- **Unbounded or fractional numbers** passed to `uint` custom events.
- **A/B `group` longer than one character.**
- **Onboarding milestones fired from render** or effects without proper deps.
- **Node relay: async `build`, captured reporter, nested `reportEntityBatch`, shared `dataDir` across services, no `await init`, no SIGTERM shutdown on ephemeral containers, entityId that differs from the client's `setUserId`.**
- **`setUserId` with different ids over time**, or the all-zero id.
- **`reportItemsReset` used as a delta.**
- **`disable*Tracking` flags** without a clear reason.
- **Manual reports of auto-captured events** (e.g. `reportButtonClick` inside an already-tracked `Pressable`).
- **`markAsTestUser` on builds already routed to the dev project.**
- **Personal data inside labels.**
- **Unpinned CDN script URL** on web.
- **Customer-side integration files named `keewano*`.**

---

## Pointers

- Docs: <https://docs.keewano.com/sdks/typescript-sdk>
- Codegen: <https://github.com/Keewano/keewano-codegen>
- Packages: `@keewano/react-native-sdk`, `@keewano/react-native-expo-sdk`, `@keewano/web-sdk`, `@keewano/node-sdk`, `@keewano/codegen`
- Dashboard: <https://app.keewano.com>
