<div align="center">
  <h1>DoorKing Gate Manager — Alexa Smart Home Skill</h1>
  <p><em>Stateless AWS Lambda adapter connecting DoorKing Gate Manager to Alexa Smart Home v3.</em></p>

  <p>
    <a href="https://github.com/rouing/doorking-alexa/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/rouing/doorking-alexa/ci.yml?branch=main&amp;style=flat-square&amp;logo=githubactions&amp;logoColor=white&amp;label=CI" alt="CI status" /></a>
    <img src="https://img.shields.io/badge/version-1.0.0-0078D4?style=flat-square" alt="Version 1.0.0" />
    <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/github/last-commit/rouing/doorking-alexa?style=flat-square&amp;color=2EA44F" alt="Last commit" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D26-339933?style=flat-square&amp;logo=node.js&amp;logoColor=white" alt="Node.js >= 26" />
    <img src="https://img.shields.io/badge/AWS%20Lambda-nodejs26.x%20arm64-FF9900?style=flat-square&amp;logo=awslambda&amp;logoColor=white" alt="AWS Lambda nodejs26.x arm64" />
    <img src="https://img.shields.io/badge/Alexa-Smart%20Home%20v3-00CAFF?style=flat-square" alt="Alexa Smart Home v3" />
    <img src="https://img.shields.io/badge/dependencies-zero%20runtime-2EA44F?style=flat-square" alt="Zero runtime dependencies" />
  </p>
</div>

---

## About

`rouing/doorking-alexa` is a stateless AWS Lambda adapter for self-hosted [DoorKing Gate Manager (`rouing/doorking-api`)](https://github.com/rouing/doorking-api) deployments. It translates Alexa Smart Home v3 directives into authenticated HTTPS calls to your API server without storing tokens, gate state, or resident data in AWS.

Because all business rules, OAuth 2.0 flows, relay permissions, rate limits, and physical actuation stay on your `doorking-api` server, the Lambda bundle ships with zero runtime dependencies and fits comfortably inside the AWS Always-Free Tier (`$0.00/month` for typical community usage) alongside free Alexa Skill Beta Testing.

> **Safety warning:** Voice unlocks trigger physical gate relays on your DoorKing hardware. Keep Alexa's **Unlock by voice** 4-digit PIN enabled for every entrance. Gates configured with `requirePasskeyForBuzz = true` are refused at both consent time and unlock time.

## Features

- **Smart Home v3 Lock Model (`SMARTLOCK`):** Exposes granted entrances via `Alexa.LockController` and `Alexa.EndpointHealth` with sanitized friendly names and opaque per-user `endpointId` values.
- **4-Digit Voice PIN Enforcement:** Unlock directives rely on Alexa's app-managed 4-digit voice PIN; users must enable **Unlock by voice** before Alexa will send an unlock request.
- **Strict No-Pulse `Lock`:** `Alexa.LockController.Lock` calls `POST /api/alexa/endpoints/:id/lock`, which never pulses a gate relay (`noop` when idle, `409 RELAY_ACTIVE` when a relay hold or timer is active).
- **Deferred Unlock & Proactive Events:** Returns `Alexa.DeferredResponse` on slow connections (such as `dks_cellular`) while `doorking-api` completes the unlock and posts async `Alexa.Response` or `ChangeReport` updates through the Alexa Event Gateway.
- **Directive Handling:**
  - `Alexa.Discovery.Discover` → `GET /api/alexa/endpoints`
  - `Alexa.LockController.Unlock` → `POST /api/alexa/endpoints/:endpointId/unlock`
  - `Alexa.LockController.Lock` → `POST /api/alexa/endpoints/:endpointId/lock`
  - `Alexa.ReportState` → `GET /api/alexa/endpoints/:endpointId/state`
  - `Alexa.Authorization.AcceptGrant` → `POST /api/alexa/accept-grant`
- **Zero Runtime Dependencies:** Built with Node.js 24 built-ins only (`fetch`, `node:crypto`, `AbortSignal.timeout`) with a `6800 ms` API request timeout inside an `8 s` Lambda timeout.

## Requirements

- A self-hosted `rouing/doorking-api` instance reachable over public HTTPS (`https://gate.example.com`).
- Node.js `>= 26` and `npm` on Linux, macOS, or WSL with `zip` installed at `/usr/bin/zip` (required by `npm run build` to package `dist/doorking-alexa-lambda.zip`).
- AWS account and [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) (for deploying `template.yaml`).
- Amazon Developer account for the [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask).

## Prerequisites & Required TLS Preflight

Amazon's Account Linking documentation states that **Let's Encrypt (`letsencrypt.org`) TLS certificates are not supported**. Before configuring Account Linking, ensure your `doorking-api` hostname serves a certificate from a supported public CA such as ZeroSSL.

With Caddy, add a `tls` block inside your existing `{$CADDY_SITE:localhost}` (or linking host) site block — do **not** add a second block for the same host — so ZeroSSL's free ACME issuer applies only to your Alexa linking host while global `cert_issuer acme` and `on_demand_tls` custom domains stay on Let's Encrypt untouched:

```caddyfile
{$CADDY_SITE:localhost} {
	tls {
		issuer acme {
			dir https://acme.zerossl.com/v2/DV90
			eab <ZEROSSL_EAB_KEY_ID> <ZEROSSL_EAB_MAC_KEY>
		}
	}
	import doorking_app
}
```

Verify the served certificate chain before configuring Alexa:

```bash
openssl s_client -connect gate.example.com:443 -servername gate.example.com
```

Confirm the issuer is **not** Let's Encrypt and the chain verifies cleanly.

## Self-Hosted Setup Runbook

### 1. Configure `doorking-api`

Generate strong random OAuth client credentials in your shell first:

```bash
echo "dk-alexa-$(openssl rand -hex 8)"
openssl rand -hex 32
```

Then paste the generated values into your `doorking-api` environment (or the `alexa` section of `config.json`). Note that Docker Compose `.env` files do **not** execute `$(...)` command substitutions — always paste the generated literal output:

```dotenv
ALEXA_CLIENT_ID=<generated-client-id>
ALEXA_CLIENT_SECRET=<generated-client-secret>
ALEXA_REDIRECT_URIS=
```

Restart `doorking-api` after updating its configuration.

### 2. Create the Smart Home Skill

1. Open the [Alexa Developer Console](https://developer.amazon.com/alexa/console/ask) and create a new skill.
2. Name: `DoorKing Gate` (or your community's preferred name).
3. Primary locale: match your users (for example, `English (US)`).
4. Experience / Model: **Smart Home**.
5. Hosting: **Provision your own**.
6. Copy the **Skill ID** (`amzn1.ask.skill.00000000-0000-0000-0000-000000000000`).
7. _(Optional — required for `dks_cellular` `DeferredResponse` and proactive tile updates)_ Enable **Permissions → Send Alexa Events**, click **SHOW** under **Alexa Skill Messaging**, copy the Client ID and Client Secret into `ALEXA_LWA_CLIENT_ID` and `ALEXA_LWA_CLIENT_SECRET` on `doorking-api`, and restart `api`. **Do this before anyone links their account in step 4.** Users who linked earlier must disable and re-enable the skill.

A starter manifest template is available at [`skill-package/skill.json.example`](skill-package/skill.json.example).

### 3. Build & Deploy with AWS SAM

Deploy into the region that matches your Alexa marketplace:

| Region      | Alexa Marketplace           |
| ----------- | --------------------------- |
| `us-east-1` | North America (`na`)        |
| `eu-west-1` | Europe / India (`eu`)       |
| `us-west-2` | Far East / Australia (`fe`) |

Build the Lambda artifact and deploy `template.yaml`:

```bash
npm ci && npm run build
sam validate --lint && sam build && sam deploy --guided
```

Provide the two required CloudFormation parameters when prompted:

- `SkillId`: your Skill ID (`amzn1.ask.skill.00000000-0000-0000-0000-000000000000`).
- `DoorkingApiBaseUrl`: your `https://` API origin with **no path or trailing slash** (for example, `https://gate.example.com`).

`template.yaml` provisions:

- `DoorkingAlexaFunction` (`nodejs26.x`, `arm64`, `256 MB` RAM, `8 s` timeout, handler `index.handler`).
- `DoorkingAlexaLogGroup` with an explicit **14-day** CloudWatch retention policy.
- `DoorkingAlexaInvokePermission` restricting invocation to `alexa-connectedhome.amazon.com` with `EventSourceToken: !Ref SkillId`.

Copy the `FunctionArn` stack output (`arn:aws:lambda:us-east-1:000000000000:function:doorking-alexa`) into the Alexa Developer Console under **Smart Home → Smart Home service endpoint** for both your deployed region (NA / EU / FE) and **Default**.

### 4. Configure Account Linking

In the Alexa Developer Console under **Account Linking**:

- **Grant Type:** `Auth Code Grant`
- **PKCE:** Enable **`S256`** _(required by `doorking-api`)_
- **Web Authorization URI:** `https://gate.example.com/api/oauth/alexa/authorize`
- **Access Token URI:** `https://gate.example.com/api/oauth/alexa/token`
- **Your Client ID:** match `ALEXA_CLIENT_ID`
- **Your Secret:** match `ALEXA_CLIENT_SECRET`
- **Your Authentication Scheme:** `HTTP Basic (Recommended)`
- **Scope:** `doorking:portal` (or `doorking:portal doorking:physical` to allow staff voice unlock)

Copy **all exact full Alexa Redirect URLs** (including `/api/skill/link/{vendorId}`) into `ALEXA_REDIRECT_URIS` on `doorking-api`, then restart `api`.

### 5. Enable & Distribute

- **Personal / Dev Testing:** Open the Alexa app → **More → Skills & Games → Your Skills → Dev** → enable the skill → sign in and choose allowed entrances → run device discovery → open each entrance's settings → enable **Unlock by voice** → set a 4-digit PIN. _(Hybrid staff/resident users must sign in with a full account session, not `social_resident`, to view or revoke connected clients.)_
- **Community / HOA Beta Testing (up to 500 residents, `$0.00/month`, no certification):** Complete **Distribution → Skill Preview** and **Privacy & Compliance** (`https://gate.example.com/privacy`), pass **Certification → Validation**, then open **Distribution → Availability → Beta Test** to invite residents by Amazon email and share the opt-in link directly.
  - Enrollment window: **30 days**.
  - Active test duration: **90 days**.
  - **Day-80 renewal reminder:** Set a calendar reminder at day 80 to create the next beta test before expiration. Re-creating a beta test preserves your existing Lambda deployment and OAuth server configuration.

## Security, Privacy & Kill-Switch Rollback

### Privacy by Design

- **No dedicated resident PII fields in AWS/Amazon:** DoorKing does not send phone-number, unit-code, resident-name, or entry-code fields to Amazon or AWS. Operator-written gate and relay labels are shared as entered after digit-sequence sanitization.
- **Opaque identifiers:** Each user receives per-user HMAC-derived `endpointId` values so raw gate or relay identifiers are not exposed.
- **Operator label hygiene:** Entrance `friendlyName` values shown in the Alexa app come from current operator-configured labels in DoorKing Gate Manager (re-evaluated on discovery). Do not put resident names, unit numbers, or phone numbers in gate or relay labels.
- **Minimal logs:** Lambda logs contain directive names, HTTP statuses, and sanitized uppercase error codes only — never bearer tokens or user identifiers. CloudWatch retains logs for 14 days.

### Cost Breakdown

| Component                                  | Usage Profile                                  | Monthly Cost |
| ------------------------------------------ | ---------------------------------------------- | ------------ |
| Amazon Developer Account & Beta Testing    | Up to 500 invited residents                    | `$0.00`      |
| AWS Lambda (`nodejs26.x`, `arm64`, 256 MB) | 1M requests & 400,000 GB-s Always-Free Tier    | `$0.00`      |
| AWS CloudWatch Logs (14-day retention)     | 5 GB ingestion & 5 GB archive Always-Free Tier | `$0.00`      |

### Immediate Kill Switch & Rollback

To disable Alexa immediately without rolling back database migrations:

1. Remove `ALEXA_CLIENT_ID` and `ALEXA_CLIENT_SECRET` from **every** configured source on `doorking-api` (both environment variables **and** the `alexa` section of your config file — an empty env var does not override the config file).
2. Restart `doorking-api`.

All `/api/oauth/alexa/*` and `/api/alexa/*` routes immediately return `404 ALEXA_DISABLED` (including requests with valid, expired, or missing tokens), and outbound Event Gateway deliveries stop. Web, Android, Windows, and MCP sessions remain unaffected.

## Local Development & Verification

Run the exact CI verification checks from the `alexa/` directory:

```bash
npm run format:check
npm run lint
npm run typecheck
npm run build
npm pack --dry-run ./dist
npm test
```

`npm run build` compiles the TypeScript sources with `tsconfig.build.json` and writes:

- `dist/index.mjs` (Lambda entry point) and compiled `dist/*.js` modules
- `dist/package.json` (ESM manifest)
- `dist/doorking-alexa-lambda.zip` (deployable archive)

## Contributing

Keep changes small and tested. Before opening a pull request, run `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm pack --dry-run ./dist`, and `npm test`, and ensure zero real hostnames, phone numbers, AWS Account IDs, Skill IDs, or credentials are committed.

## Related Repositories

| Repository                                                                      | Description                                                                                                                                       |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`rouing/doorking-api`](https://github.com/rouing/doorking-api)                 | Headless Fastify REST API, PostgreSQL 18 store, DKS Cloud SOAP & direct transports, Series 30 / 4E / 1812 binary codecs, and OpenAPI docs         |
| [`rouing/doorking-webui`](https://github.com/rouing/doorking-webui)             | React 19 + Material 3 (`floor/material`) + Vite 8 PWA with Web Serial (`local_serial`) and live bridge provisioning                               |
| [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp)                 | REST-backed MCP server (`@rouing/doorking-mcp`) with stdio & Streamable HTTP, OAuth 2.1, and per-relay scopes                                     |
| [`rouing/doorking-protocol`](https://github.com/rouing/doorking-protocol)       | Shared browser-safe TypeScript package (`@rouing/doorking-protocol`) for Series 30/4E & 1812 byte streams, bridge-host helpers, and API contracts |
| [`rouing/doorking-android`](https://github.com/rouing/doorking-android)         | Native Kotlin + Jetpack Compose Material 3 app for Android, Wear OS widgets, Android Auto, and AppFunctions                                       |
| [`rouing/doorking-win`](https://github.com/rouing/doorking-win)                 | Native Windows 11 WinUI 3 + Windows App SDK + .NET 10 desktop client (ARM64 & x64)                                                                |
| [`rouing/doorking-lora-bridge`](https://github.com/rouing/doorking-lora-bridge) | ESP32-P4 Rev 3.x RS-232/LoRa USB-to-WSS bridge firmware (ESP-IDF v6.1.1; `p4-eth`, `p4-wifi6`, `p4-nano`)                                         |
| [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)           | Public Docker Compose + Caddy On-Demand TLS deployment consuming multi-arch GHCR images                                                           |
| **[`rouing/doorking-alexa`](https://github.com/rouing/doorking-alexa)**         | Stateless AWS Lambda Alexa Smart Home v3 adapter (`nodejs26.x`, `arm64`, zero runtime deps)                                                       |

## Disclaimer

This is an independent open-source project. It is not affiliated with, endorsed by, or sponsored by DoorKing, Inc. (DKS) or Amazon.

## License

Licensed under the [MIT License](LICENSE).

_Last reviewed: 2026-12-28_
