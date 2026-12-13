# @keewano/web-sdk

Keewano analytics SDK for web browsers. It runs inside your page, tracks the usual behaviour
automatically, and posts events to the JSON ingestion API.

No SDK call can throw into your page - every `Keewano.*` method is wrapped, and an internal
failure is reported with `console.error` and never propagates.

## Install

```bash
npm install @keewano/web-sdk
```

## Usage

```ts
import { Keewano } from '@keewano/web-sdk';

Keewano.init({ apiKey: 'YOUR_API_KEY' });
Keewano.reportButtonClick('Checkout');
```

Or via the script snippet (CDN, no build step). The stub defines the
same methods as the npm API; calls made before the bundle loads are
queued and replayed in order once it arrives. Calls made before
`init` are buffered (up to 1000) and flushed in arrival order once
`init` lands, so call order relative to `init` does not matter:

<!-- The stub line below must stay byte-identical to the versioned SNIPPET_STUB_SOURCE the snippet test executes. -->
<!-- prettier-ignore -->
```html
<script>
  window.keewano=window.keewano||function(){var k={q:[],v:1},m="init shutdown isReady setUserId resetState setUserConsent markAsTestUser reportButtonClick reportWindowOpen reportWindowClose reportOnboardingMilestone reportABTestGroupAssignment reportInAppPurchase reportInAppPurchaseItemsGranted reportAdOffered reportAdRevenue reportAdItemsGranted reportSubscriptionRevenue reportSubscriptionItemsGranted reportItemsExchange reportItemsReset reportInstallCampaign reportGameLanguage reportCustomEvent logError".split(" ");for(var i=0;i<m.length;i++)(function(n){k[n]=function(){k.q.push([n].concat([].slice.call(arguments)))}})(m[i]);return k}();
</script>
<script async src="https://unpkg.com/@keewano/web-sdk@VERSION/dist/browser/keewano.iife.js"></script>
<script>
  keewano.init({ apiKey: 'YOUR_API_KEY' });
  keewano.reportButtonClick('Checkout');
</script>
```

Replace `VERSION` with the version you want. Always pin one:
without it the URL resolves to whatever is newest, so a future
release would start running on your pages without you deploying
anything.

Pushing `[method, ...args]` tuples into `keewano.q` directly also
works and reaches methods added after the stub was pasted.

## Supported browsers

The two delivery channels have different floors, because only one of
them is compiled by us.

The prebuilt script bundle is built with a Safari 15.4 target, so every
language feature newer than that is transpiled away before it reaches
the page. It runs on that Safari and on any Chromium or Firefox build
that understands the same level of JavaScript.

The npm package ships untranspiled modern JavaScript. Its floor is
whatever your own bundler targets, not ours, because the SDK is
compiled as part of your app.

Either way, the one platform feature the SDK depends on is the Web
Locks API: it elects a single sending tab per origin, so several open
tabs do not ship the same queue. Safari added it in 15.4, which is why
the bundle targets that release; test for `navigator.locks` if you need
to know whether some other browser you support has it.

Where it is missing the SDK still collects and still delivers. Each
open tab simply runs its own send loop instead of queueing behind an
elected one, so a visitor with several tabs can send the same events
more than once, and the backend deduplicates them.

## Consent

By default events flow immediately. Where the visitor must consent
first, turn the gate on: events then accumulate on the client from the
first moment, but nothing is sent until the page signals consent.

```ts
Keewano.init({ apiKey: 'YOUR_API_KEY', requireUserConsent: true });
```

Wire your consent banner to one call:

```ts
Keewano.setUserConsent(true); // grant: held data ships, delivery starts
Keewano.setUserConsent(false); // deny: everything held is deleted
```

Call it any time after `init` is issued (snippet pages can call it
even earlier - it queues like every other method). The decision
persists across visits, and a later call changes it: `false` after a
grant deletes everything held and stops delivery, `true` after a
refusal resumes it - the same rule the device SDKs follow.

All SDK state (identity, consent, the session, the event queue) lives in
first-party storage on your origin - localStorage, sessionStorage,
first-party cookies, and IndexedDB. The SDK sets no third-party cookies,
and at runtime it talks to nothing but the Keewano ingress.

## Custom events

For events specific to your product beyond the built-in set, see
[Custom Events Codegen](https://docs.keewano.com/sdks/keewano-codegen) and use the `web` target.

## Documentation

|                                                                                       |                                                                                                                      |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [Browser (Web SDK)](https://docs.keewano.com/sdks/typescript-sdk/web)                 | The full browser guide - Content Security Policy, multi-tab behaviour, page-close handling, storage lifetime, limits |
| [Configuration](https://docs.keewano.com/sdks/typescript-sdk/configuration)           | Every `init` option                                                                                                  |
| [Automatic Tracking](https://docs.keewano.com/sdks/typescript-sdk/automatic-tracking) | What is captured with no extra code                                                                                  |
| [Event Types](https://docs.keewano.com/sdks/typescript-sdk/event-types)               | The full map of events                                                                                               |
| [Windows and Buttons](https://docs.keewano.com/sdks/typescript-sdk/windows)           | Button clicks, windows, and popups                                                                                   |
| [In-App Purchases](https://docs.keewano.com/sdks/typescript-sdk/in-app-purchases)     | Purchases and granted items                                                                                          |
| [Ad Revenue](https://docs.keewano.com/sdks/typescript-sdk/ad-revenue)                 | Ad offers, revenue, and rewarded items                                                                               |
| [Custom Events](https://docs.keewano.com/sdks/typescript-sdk/custom-events)           | Your own typed events                                                                                                |
| [Privacy](https://docs.keewano.com/sdks/typescript-sdk/privacy)                       | Consent gate and opt-out                                                                                             |
| [All TypeScript guides](https://docs.keewano.com/sdks/typescript-sdk)                 | Every guide shared by the TypeScript SDKs                                                                            |

## License

MIT
