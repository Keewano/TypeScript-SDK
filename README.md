# Keewano TypeScript SDK

This is the official Keewano SDK for TypeScript and JavaScript. It enables seamless integration of KeewanoDB into your
React Native, Expo, Node.js and browser applications. You can use the SDK while storing data in KeewanoDB: its compact data format and
background processing let your application run smoothly under big data loads and with minimal
hardware requirements. KeewanoDB stores the data in an AI-native format and provides your
applications and agents with an agentic database, temporal memory and dynamic capabilities in one
place.

Learn more about querying data with [MCP](https://docs.keewano.com/analytics/mcp-for-agents),
[SQL](https://docs.keewano.com/sql-query-studio/guide) and
[LUA](https://docs.keewano.com/lua-scripting/guide).

## Getting started

Install the package for your platform:

```bash
npm install @keewano/react-native-expo-sdk                 # Expo
npm install @keewano/react-native-sdk react-native-fs      # bare React Native
npm install @keewano/node-sdk                              # Node.js server relay
npm install @keewano/web-sdk                               # browser
```

Initialize once, early in your app's lifecycle, and report events:

```typescript
import { Keewano } from '@keewano/web-sdk'; // or your platform's package

Keewano.init({ apiKey: 'your-project-api-key' });

Keewano.reportButtonClick('Checkout');
Keewano.reportInAppPurchase({ productName: 'storage_100gb', price: { priceUsdCents: 499 } });
Keewano.reportOnboardingMilestone('profile_completed');
```

The same API serves games too, with game-specific names such as `reportButtonClick('Play')`
or `reportOnboardingMilestone('TutorialComplete')`.

App lifecycle, button taps, deep links and errors are tracked automatically from the moment `init`
is called.

## Install with AI

We also provide an optional [Claude Code skill](skill/keewano-typescript-sdk/) to help you with the
integration. Copy the `skill/keewano-typescript-sdk/` folder into `<your-project>/.claude/skills/`
or `~/.claude/skills/` and restart Claude Code.

## Documentation

For comprehensive guides, API references and further details on integrating the Keewano SDK into
your projects, visit our [Documentation Site](https://docs.keewano.com/sdks/typescript-sdk).

## License

[MIT](LICENSE).
