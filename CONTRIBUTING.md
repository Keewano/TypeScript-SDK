# Contributing to the Keewano TypeScript SDK

How to build and test the SDK itself. None of this is needed to use it.

## Prerequisites

- **Node.js 20+** (the exact version is in `.nvmrc`).
- npm, which comes with Node. The repository is a monorepo managed with npm workspaces, so one
  `npm install` at the root installs every package's dependencies.

## Project layout

```
<repo directory>/
├── package.json                  # workspace root: shared scripts and dev tools
├── packages/
│   ├── core/                     # @keewano/core - platform-agnostic core
│   ├── react-native-sdk/         # @keewano/react-native-sdk - bare React Native SDK
│   ├── react-native-expo-sdk/    # @keewano/react-native-expo-sdk - Expo SDK
│   ├── node-sdk/                 # @keewano/node-sdk - Node.js server relay SDK
│   └── web-sdk/                  # @keewano/web-sdk - browser SDK
├── scripts/                      # build and release helpers
├── skill/keewano-typescript-sdk/ # optional Claude Code skill for integrators
├── docs/                         # user-facing guides (published to docs.keewano.com)
└── docs-internal/                # internal settings
```

`@keewano/codegen`, the custom-events code generator, lives in its own repository: one tool serves
several Keewano SDKs, so it is not tied to this workspace.

## Building & testing

```bash
npm install        # install all workspace dependencies
npm run lint       # lint
npm run format     # prettier check (npm run format:fix to write)
npm run typecheck
npm test           # unit tests
npm run build      # build every package
```

## Using a local build in an app

Build, then pack `@keewano/core` together with the package your app uses:

```bash
npm run build
npm pack -w @keewano/core -w @keewano/react-native-sdk
```

Install every tarball in the app in one command, so the package resolves `@keewano/core` to your
local build rather than the published one:

```bash
npm install /path/to/keewano-core-0.0.0.tgz /path/to/keewano-react-native-sdk-0.0.0.tgz
```

For the Expo SDK, pack and install `@keewano/react-native-sdk` as well, since it builds on it.
