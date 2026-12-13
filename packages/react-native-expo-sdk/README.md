# @keewano/react-native-expo-sdk

Keewano analytics for Expo, managed or dev-client: the full `@keewano/react-native-sdk` API plus
Expo adapters - `expo-file-system` storage and `useKeewanoNavigation` for Expo Router. Built on
the same platform-agnostic core as the React Native, Web, and Node.js SDKs.

## Install

```bash
npm install @keewano/react-native-expo-sdk
```

Expo apps already provide the peers the SDK needs (`expo-file-system` and `expo-constants`), so
there is nothing else to install.

Using bare React Native? Use
[`@keewano/react-native-sdk`](https://www.npmjs.com/package/@keewano/react-native-sdk) instead.

## Initialize

Call `init` once, early in your app's lifecycle. It is idempotent, so a second call (such as
a Fast Refresh re-render) logs a warning and joins the first one.

```typescript
import { useEffect } from 'react';
import { Keewano } from '@keewano/react-native-expo-sdk';

export default function App() {
  useEffect(() => {
    void Keewano.init({ apiKey: 'YOUR_API_KEY' });
  }, []);

  // ... your app
}
```

`apiKey` is the only required option. As soon as `init` resolves you are already collecting
data: app lifecycle, button taps, deep links, and errors are tracked automatically; screen
tracking is one opt-in hook away.

## Identify your users

Each install gets an anonymous id automatically. If your product has its own user id,
associate it once it is known so Keewano can recognise the user across devices.

```typescript
// 36-char hyphenated UUID
Keewano.setUserId('11111111-1111-4111-8111-111111111111');

// or a numeric id
Keewano.setUserId(1234567890n);
```

## Report events

For product-specific moments, call the manual API. Every method is fire-and-forget - it never
throws into your call site and never blocks the UI.

```typescript
Keewano.reportButtonClick('Checkout');
Keewano.reportInAppPurchase({ productName: 'storage_100gb', price: { priceUsdCents: 499 } });
Keewano.reportOnboardingMilestone('profile_completed');
```

In a game the same calls take game-specific names, such as `reportButtonClick('Play')`.

For events specific to your product beyond the built-in set, see
[Custom Events Codegen](https://docs.keewano.com/sdks/keewano-codegen).

## Documentation

The shared TypeScript SDK guides cover every option and event family in depth:

|                                                                                                   |                                                                  |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [Getting Started](https://docs.keewano.com/sdks/typescript-sdk/getting-started)                   | Install, initialise, first events                                |
| [Configuration](https://docs.keewano.com/sdks/typescript-sdk/configuration)                       | Every `init` option - consent gate, opt-out flags, custom events |
| [Automatic Tracking](https://docs.keewano.com/sdks/typescript-sdk/automatic-tracking)             | What is captured with no extra code                              |
| [Event Types](https://docs.keewano.com/sdks/typescript-sdk/event-types)                           | The full map of events                                           |
| [Windows and Buttons](https://docs.keewano.com/sdks/typescript-sdk/windows)                       | Button clicks, windows, and popups                               |
| [In-App Purchases](https://docs.keewano.com/sdks/typescript-sdk/in-app-purchases)                 | Purchases and granted items                                      |
| [Ad Revenue](https://docs.keewano.com/sdks/typescript-sdk/ad-revenue)                             | Ad offers, revenue, and rewarded items                           |
| [Subscription Revenue](https://docs.keewano.com/sdks/typescript-sdk/subscription-revenue)         | Recurring revenue and perks                                      |
| [Item Economy](https://docs.keewano.com/sdks/typescript-sdk/item-economy)                         | Exchanges and inventory resets                                   |
| [Onboarding](https://docs.keewano.com/sdks/typescript-sdk/onboarding)                             | Onboarding milestones                                            |
| [A/B Testing](https://docs.keewano.com/sdks/typescript-sdk/ab-testing)                            | Test group assignment                                            |
| [Install Campaign](https://docs.keewano.com/sdks/typescript-sdk/install-campaign)                 | Attribution and campaign reporting                               |
| [Custom Events](https://docs.keewano.com/sdks/typescript-sdk/custom-events)                       | Your own typed events                                            |
| [Privacy](https://docs.keewano.com/sdks/typescript-sdk/privacy)                                   | Consent gate and opt-out                                         |
| [Offline](https://docs.keewano.com/sdks/typescript-sdk/offline)                                   | Behaviour without a connection                                   |
| [Integration Testing](https://docs.keewano.com/sdks/typescript-sdk/integration-testing)           | Verifying your integration                                       |
| [Existing App Integration](https://docs.keewano.com/sdks/typescript-sdk/existing-app-integration) | Adding the SDK to an app with an established user base           |
| [Example Integration](https://docs.keewano.com/sdks/typescript-sdk/example-integration)           | A worked end-to-end example                                      |
| [All TypeScript guides](https://docs.keewano.com/sdks/typescript-sdk)                             | Every guide shared by the TypeScript SDKs                        |

## License

MIT
