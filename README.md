<div align="center">
  <h1>DoorKing Gate Manager — Alexa Smart Home</h1>
  <p><em>Stateless AWS Lambda (<code>nodejs26.x</code>, <code>arm64</code>) adapter for Alexa Smart Home v3.</em></p>
  <p>
    <a href="https://github.com/rouing/doorking-alexa/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/rouing/doorking-alexa/ci.yml?branch=main&amp;style=flat-square&amp;logo=githubactions&amp;logoColor=white&amp;label=CI" alt="CI status" /></a>
    <img src="https://img.shields.io/badge/version-1.0.0-0078D4?style=flat-square" alt="Version 1.0.0" />
    <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" />
    <a href="https://doorking-docs.docs7.io/alexa/overview"><img src="https://img.shields.io/badge/Docs-Docs7-0090ff?style=flat-square" alt="Documentation" /></a>
    <img src="https://img.shields.io/github/last-commit/rouing/doorking-alexa?style=flat-square&amp;color=2EA44F" alt="Last commit" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D26-339933?style=flat-square&amp;logo=node.js&amp;logoColor=white" alt="Node.js >= 26" />
    <img src="https://img.shields.io/badge/Lambda-nodejs26.x%20arm64-FF9900?style=flat-square&amp;logo=awslambda&amp;logoColor=white" alt="AWS Lambda" />
    <img src="https://img.shields.io/badge/deps-zero%20runtime-2EA44F?style=flat-square" alt="Zero runtime dependencies" />
  </p>
</div>

---

## Overview

`rouing/doorking-alexa` translates Alexa Smart Home v3 directives into authenticated HTTPS calls to [`doorking-api`](https://github.com/rouing/doorking-api) without storing tokens, gate state, or resident data in AWS. All OAuth 2.0 flows, permissions, rate limits, and relay actuation stay on your server.

> **Safety warning:** Voice unlocks pulse physical gate relays. Keep Alexa's **Unlock by voice** 4-digit PIN enabled. Gates with `requirePasskeyForBuzz = true` are refused at consent and unlock time.

## Documentation

- **Alexa Smart Home Guide:** [doorking-docs.docs7.io/alexa/overview](https://doorking-docs.docs7.io/alexa/overview)
- **AI Agent Index:** [doorking-docs.docs7.io/llms.txt](https://doorking-docs.docs7.io/llms.txt)
- **Manifest Template:** [`skill-package/skill.json.example`](skill-package/skill.json.example)

## Features

- **`SMARTLOCK` model:** `Alexa.LockController` + `EndpointHealth` with opaque `endpointId` values.
- **No-pulse `Lock`:** `POST /api/alexa/endpoints/:endpointId/lock` (`noop` / `409 RELAY_ACTIVE`).
- **Deferred unlock:** `Alexa.DeferredResponse` on `dks_cellular` with async Event Gateway updates.
- **Zero runtime deps:** Built-ins only (`6800 ms` timeout inside `8 s` Lambda).
- **Kill switch:** Unsetting `ALEXA_CLIENT_ID`/`SECRET` returns `404 ALEXA_DISABLED`.

## Requirements

- Public HTTPS `doorking-api` (`https://gate.example.com`) with a **non-Let's Encrypt TLS certificate**
- Node.js `>= 26`, `npm`, `/usr/bin/zip`, [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), and an Amazon Developer account

## TLS Preflight

Amazon Account Linking **rejects Let's Encrypt**. Serve your Alexa linking host with a supported CA (such as ZeroSSL) and verify before linking:

```bash
openssl s_client -connect gate.example.com:443 -servername gate.example.com
```

## Quick Start

```bash
# Generate OAuth credentials for doorking-api (.env does not run $())
echo "dk-alexa-$(openssl rand -hex 8)"
openssl rand -hex 32

# Build & deploy (us-east-1 NA, eu-west-1 EU, us-west-2 FE)
npm ci && npm run build
sam validate --lint && sam build && sam deploy --guided
```

Supply `SkillId` and `DoorkingApiBaseUrl` (origin only, no trailing slash). Point your skill's Smart Home endpoint at `FunctionArn` and enable **PKCE `S256`**.

## Development & Tests

```bash
npm run format:check && npm run lint && npm run typecheck
npm run build && npm pack --dry-run ./dist && npm test
```

## Contributing

Pass all checks above before opening a PR. Never commit real hostnames, phone numbers, AWS Account IDs, Skill IDs, or credentials.

## Related Repositories

| Repository                                                                      | Docs                                                                   | Description                        |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------- |
| [`rouing/doorking-api`](https://github.com/rouing/doorking-api)                 | [Docs](https://doorking-api.docs7.io)                                  | Fastify API, PostgreSQL 18, codecs |
| [`rouing/doorking-webui`](https://github.com/rouing/doorking-webui)             | [Docs](https://doorking-docs.docs7.io/web-ui/overview)                 | React 19 + `floor/material` PWA    |
| [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp)                 | [Docs](https://doorking-mcp.docs7.io)                                  | MCP stdio & Streamable HTTP        |
| [`rouing/doorking-protocol`](https://github.com/rouing/doorking-protocol)       | [Docs](https://doorking-protocol.docs7.io)                             | Browser-safe protocol package      |
| [`rouing/doorking-android`](https://github.com/rouing/doorking-android)         | [Docs](https://doorking-docs.docs7.io/android/overview)                | Android, Wear OS & Auto app        |
| [`rouing/doorking-win`](https://github.com/rouing/doorking-win)                 | [Docs](https://doorking-docs.docs7.io/windows/overview)                | Windows 11 WinUI 3 client          |
| [`rouing/doorking-lora-bridge`](https://github.com/rouing/doorking-lora-bridge) | [Docs](https://doorking-docs.docs7.io/bridge/overview-and-variants)    | ESP32-P4 USB-to-WSS bridge         |
| [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)           | [Docs](https://doorking-docs.docs7.io/deploy/docker-compose-and-caddy) | Docker Compose + Caddy stack       |
| **[`rouing/doorking-alexa`](https://github.com/rouing/doorking-alexa)**         | [Docs](https://doorking-docs.docs7.io/alexa/overview)                  | Alexa Smart Home v3 Lambda         |
| [`rouing/doorking-docs`](https://github.com/rouing/doorking-docs)               | [Docs](https://doorking-docs.docs7.io)                                 | Unified Docs7 portal               |

## Disclaimer

Independent open-source project; not affiliated with, endorsed by, or sponsored by DoorKing, Inc. (DKS) or Amazon.

## License

Licensed under the [MIT License](LICENSE).

_Last reviewed: 2026-12-31_
