import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHandler } from '../src/handler.ts';

const BASE_URL = 'https://gate.example.com';
const TOKEN = 'dks_synthetic_secret_token_value';
const PHONE = '5550100';
const ENDPOINT_ID = 'dk_9f8e7d6c5b4a3210fedcba98';
const FIXED_TIME = '2026-12-28T11:05:00.000Z';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function defaultEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    DOORKING_API_BASE_URL: BASE_URL,
    AWS_REGION: 'us-east-1',
    ...overrides,
  };
}

function discoverDirective(token: string | undefined = TOKEN): unknown {
  return {
    directive: {
      header: {
        namespace: 'Alexa.Discovery',
        name: 'Discover',
        payloadVersion: '3',
        messageId: 'msg-discover-1',
      },
      payload: {
        scope: token === undefined ? {} : { type: 'BearerToken', token },
      },
    },
  };
}

function unlockDirective(
  overrides: {
    token?: string;
    messageId?: string;
    correlationToken?: string;
    endpointId?: string;
  } = {},
): unknown {
  const token = 'token' in overrides ? overrides.token : TOKEN;
  const messageId = 'messageId' in overrides ? overrides.messageId : 'msg-unlock-1';
  const correlationToken =
    'correlationToken' in overrides ? overrides.correlationToken : 'corr-unlock-1';
  const endpointId = 'endpointId' in overrides ? overrides.endpointId : ENDPOINT_ID;
  return {
    directive: {
      header: {
        namespace: 'Alexa.LockController',
        name: 'Unlock',
        payloadVersion: '3',
        ...(messageId !== undefined ? { messageId } : {}),
        ...(correlationToken !== undefined ? { correlationToken } : {}),
      },
      endpoint: {
        scope: token === undefined ? {} : { type: 'BearerToken', token },
        ...(endpointId !== undefined ? { endpointId } : {}),
      },
      payload: {},
    },
  };
}

function lockDirective(token: string | undefined = TOKEN): unknown {
  return {
    directive: {
      header: {
        namespace: 'Alexa.LockController',
        name: 'Lock',
        payloadVersion: '3',
        messageId: 'msg-lock-1',
        correlationToken: 'corr-lock-1',
      },
      endpoint: {
        scope: token === undefined ? {} : { type: 'BearerToken', token },
        endpointId: ENDPOINT_ID,
      },
      payload: {},
    },
  };
}

function reportStateDirective(token: string | undefined = TOKEN): unknown {
  return {
    directive: {
      header: {
        namespace: 'Alexa',
        name: 'ReportState',
        payloadVersion: '3',
        messageId: 'msg-state-1',
        correlationToken: 'corr-state-1',
      },
      endpoint: {
        scope: token === undefined ? {} : { type: 'BearerToken', token },
        endpointId: ENDPOINT_ID,
      },
      payload: {},
    },
  };
}

function acceptGrantDirective(token: string | undefined = TOKEN, code = 'lwa-grant-code'): unknown {
  return {
    directive: {
      header: {
        namespace: 'Alexa.Authorization',
        name: 'AcceptGrant',
        payloadVersion: '3',
        messageId: 'msg-grant-1',
      },
      payload: {
        grant: { type: 'OAuth2.AuthorizationCode', code },
        grantee: token === undefined ? {} : { type: 'BearerToken', token },
      },
    },
  };
}

describe('Alexa Smart Home v3 Lambda handler', () => {
  it('handles Discover with dynamic proactivelyReported (true and false)', async () => {
    const calls: string[] = [];
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: (input, init) => {
        assert.ok(typeof input === 'string');
        calls.push(`${init?.method} ${input}`);
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('authorization'), `Bearer ${TOKEN}`);
        return Promise.resolve(
          jsonResponse({
            endpoints: [
              {
                endpointId: ENDPOINT_ID,
                friendlyName: 'Main Gate',
                description: 'DoorKing Gate Entrance (Momentary Unlock)',
                manufacturerName: 'DoorKing',
                reachable: true,
                lockState: 'LOCKED',
                proactivelyReported: true,
              },
              {
                endpointId: 'dk_0123456789abcdef01234567',
                friendlyName: 'Side Gate',
                description: 'DoorKing Gate Entrance (Momentary Unlock)',
                manufacturerName: 'DoorKing',
                reachable: true,
                lockState: 'LOCKED',
                proactivelyReported: false,
              },
            ],
          }),
        );
      },
    });

    const res = await handler(discoverDirective());
    assert.deepEqual(calls, [`GET ${BASE_URL}/api/alexa/endpoints`]);
    assert.equal(res.event.header.namespace, 'Alexa.Discovery');
    assert.equal(res.event.header.name, 'Discover.Response');
    assert.equal(res.event.header.payloadVersion, '3');

    const endpoints = res.event.payload.endpoints as Record<string, unknown>[];
    assert.equal(endpoints.length, 2);

    const first = endpoints[0];
    const second = endpoints[1];
    assert.ok(first && second);
    assert.deepEqual(first.displayCategories, ['SMARTLOCK']);
    assert.deepEqual(first.cookie, {});
    assert.deepEqual(first.additionalAttributes, {
      manufacturer: 'DoorKing',
      model: 'DoorKing Gate Manager',
    });

    const firstCaps = first.capabilities as {
      interface: string;
      properties?: { proactivelyReported: boolean; retrievable: boolean };
    }[];
    const lockCap = firstCaps.find((c) => c.interface === 'Alexa.LockController');
    const healthCap = firstCaps.find((c) => c.interface === 'Alexa.EndpointHealth');
    assert.equal(lockCap?.properties?.proactivelyReported, true);
    assert.equal(lockCap?.properties?.retrievable, true);
    assert.equal(healthCap?.properties?.proactivelyReported, false);
    assert.equal(healthCap?.properties?.retrievable, true);

    const secondCaps = second.capabilities as {
      interface: string;
      properties?: { proactivelyReported: boolean };
    }[];
    const secondLockCap = secondCaps.find((c) => c.interface === 'Alexa.LockController');
    assert.equal(secondLockCap?.properties?.proactivelyReported, false);
  });

  it('handles Unlock 200 completed synchronously and omits endpoint.scope', async () => {
    let seenBody: unknown;
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: (input, init) => {
        assert.equal(input, `${BASE_URL}/api/alexa/endpoints/${ENDPOINT_ID}/unlock`);
        assert.equal(init?.method, 'POST');
        assert.equal(init?.redirect, 'error');
        assert.ok(typeof init.body === 'string');
        seenBody = JSON.parse(init.body);
        return Promise.resolve(
          jsonResponse({
            status: 'completed',
            endpointId: ENDPOINT_ID,
            lockState: 'UNLOCKED',
            alreadyOpen: false,
            sampledAt: FIXED_TIME,
          }),
        );
      },
    });

    const res = await handler(unlockDirective());
    assert.deepEqual(seenBody, {
      directiveId: 'msg-unlock-1',
      correlationToken: 'corr-unlock-1',
    });
    assert.equal(res.event.header.namespace, 'Alexa');
    assert.equal(res.event.header.name, 'Response');
    assert.equal(res.event.header.correlationToken, 'corr-unlock-1');
    assert.deepEqual(res.event.endpoint, { endpointId: ENDPOINT_ID });
    assert.equal('scope' in (res.event.endpoint ?? {}), false);
    assert.deepEqual(res.context?.properties, [
      {
        namespace: 'Alexa.LockController',
        name: 'lockState',
        value: 'UNLOCKED',
        timeOfSample: FIXED_TIME,
        uncertaintyInMilliseconds: 1000,
      },
      {
        namespace: 'Alexa.EndpointHealth',
        name: 'connectivity',
        value: { value: 'OK' },
        timeOfSample: FIXED_TIME,
        uncertaintyInMilliseconds: 1000,
      },
    ]);
  });

  it('handles Unlock 202 deferred with Alexa.DeferredResponse and omits endpoint.scope', async () => {
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: () =>
        Promise.resolve(
          jsonResponse(
            {
              status: 'deferred',
              endpointId: ENDPOINT_ID,
              estimatedDeferralInSeconds: 20,
            },
            202,
          ),
        ),
    });

    const res = await handler(unlockDirective());
    assert.equal(res.event.header.name, 'DeferredResponse');
    assert.equal(res.event.header.correlationToken, 'corr-unlock-1');
    assert.deepEqual(res.event.endpoint, { endpointId: ENDPOINT_ID });
    assert.equal('scope' in (res.event.endpoint ?? {}), false);
    assert.deepEqual(res.event.payload, { estimatedDeferralInSeconds: 20 });
  });

  it('defaults estimatedDeferralInSeconds to 15 when omitted', async () => {
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: () =>
        Promise.resolve(jsonResponse({ status: 'deferred', endpointId: ENDPOINT_ID }, 202)),
    });

    const res = await handler(unlockDirective());
    assert.deepEqual(res.event.payload, { estimatedDeferralInSeconds: 15 });
  });

  it('rejects Unlock missing messageId, correlationToken, or endpointId without fetching', async () => {
    let fetchCount = 0;
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: () => {
        fetchCount += 1;
        return Promise.resolve(jsonResponse({}));
      },
    });

    for (const bad of [
      unlockDirective({ messageId: undefined }),
      unlockDirective({ correlationToken: undefined }),
      unlockDirective({ endpointId: undefined }),
    ]) {
      const res = await handler(bad);
      assert.equal(res.event.payload.type, 'INVALID_DIRECTIVE');
    }
    assert.equal(fetchCount, 0);
  });

  it('handles Lock 200 noop omitting endpoint.scope and 409 RELAY_ACTIVE', async () => {
    const noopHandler = createHandler({
      env: defaultEnv(),
      fetchImpl: (input, init) => {
        assert.equal(input, `${BASE_URL}/api/alexa/endpoints/${ENDPOINT_ID}/lock`);
        assert.equal(init?.body, '{}');
        return Promise.resolve(
          jsonResponse({
            status: 'noop',
            endpointId: ENDPOINT_ID,
            lockState: 'LOCKED',
            sampledAt: FIXED_TIME,
          }),
        );
      },
    });
    const okRes = await noopHandler(lockDirective());
    assert.equal(okRes.event.header.name, 'Response');
    assert.deepEqual(okRes.event.endpoint, { endpointId: ENDPOINT_ID });
    assert.equal(okRes.context?.properties[0]?.value, 'LOCKED');

    const activeHandler = createHandler({
      env: defaultEnv(),
      fetchImpl: () =>
        Promise.resolve(jsonResponse({ error: 'Relay active', code: 'RELAY_ACTIVE' }, 409)),
    });
    const errRes = await activeHandler(lockDirective());
    assert.equal(errRes.event.payload.type, 'NOT_SUPPORTED_IN_CURRENT_MODE');
    assert.equal(errRes.event.payload.currentDeviceMode, 'OTHER');
  });

  it('handles ReportState omitting endpoint.scope for reachable and unreachable gates', async () => {
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: () =>
        Promise.resolve(
          jsonResponse({
            endpointId: ENDPOINT_ID,
            reachable: false,
            lockState: 'LOCKED',
            sampledAt: FIXED_TIME,
          }),
        ),
    });

    const res = await handler(reportStateDirective());
    assert.equal(res.event.header.namespace, 'Alexa');
    assert.equal(res.event.header.name, 'StateReport');
    assert.deepEqual(res.event.endpoint, { endpointId: ENDPOINT_ID });
    assert.equal('scope' in (res.event.endpoint ?? {}), false);
    assert.deepEqual(res.context?.properties[1]?.value, { value: 'UNREACHABLE' });
  });

  it('maps AWS regions for AcceptGrant and refuses unsupported regions', async () => {
    for (const [awsRegion, expected] of [
      ['us-east-1', 'na'],
      ['eu-west-1', 'eu'],
      ['us-west-2', 'fe'],
    ] as const) {
      let seenBody: unknown;
      const handler = createHandler({
        env: defaultEnv({ AWS_REGION: awsRegion }),
        fetchImpl: (input, init) => {
          assert.equal(input, `${BASE_URL}/api/alexa/accept-grant`);
          assert.equal(init?.redirect, 'error');
          assert.ok(init && typeof init.body === 'string');
          seenBody = JSON.parse(init.body);
          return Promise.resolve(jsonResponse({ ok: true }));
        },
      });
      const res = await handler(acceptGrantDirective());
      assert.deepEqual(seenBody, { code: 'lwa-grant-code', region: expected });
      assert.equal(res.event.header.namespace, 'Alexa.Authorization');
      assert.equal(res.event.header.name, 'AcceptGrant.Response');
    }

    const badRegionHandler = createHandler({
      env: defaultEnv({ AWS_REGION: 'ap-southeast-2' }),
      fetchImpl: () => {
        throw new Error('should not be called');
      },
    });
    const badRes = await badRegionHandler(acceptGrantDirective());
    assert.equal(badRes.event.header.namespace, 'Alexa.Authorization');
    assert.equal(badRes.event.header.name, 'ErrorResponse');
    assert.equal(badRes.event.payload.type, 'ACCEPT_GRANT_FAILED');
  });

  it('splits AcceptGrant errors between ACCEPT_GRANT_FAILED and credential errors', async () => {
    const cases: {
      status: number;
      body: Record<string, unknown>;
      namespace: string;
      type: string;
    }[] = [
      {
        status: 502,
        body: { code: 'LWA_EXCHANGE_FAILED', error: 'LWA failed' },
        namespace: 'Alexa.Authorization',
        type: 'ACCEPT_GRANT_FAILED',
      },
      {
        status: 503,
        body: { code: 'ALEXA_EVENTS_NOT_CONFIGURED', error: 'Not configured' },
        namespace: 'Alexa.Authorization',
        type: 'ACCEPT_GRANT_FAILED',
      },
      {
        status: 500,
        body: {},
        namespace: 'Alexa.Authorization',
        type: 'ACCEPT_GRANT_FAILED',
      },
      {
        status: 502,
        body: {},
        namespace: 'Alexa.Authorization',
        type: 'ACCEPT_GRANT_FAILED',
      },
      {
        status: 200,
        body: {},
        namespace: 'Alexa.Authorization',
        type: 'ACCEPT_GRANT_FAILED',
      },
      {
        status: 200,
        body: { ok: false },
        namespace: 'Alexa.Authorization',
        type: 'ACCEPT_GRANT_FAILED',
      },
      {
        status: 401,
        body: { code: 'TOKEN_EXPIRED', error: 'Expired' },
        namespace: 'Alexa',
        type: 'EXPIRED_AUTHORIZATION_CREDENTIAL',
      },
      {
        status: 401,
        body: { code: 'TOKEN_INVALID', error: 'Invalid' },
        namespace: 'Alexa',
        type: 'INVALID_AUTHORIZATION_CREDENTIAL',
      },
      {
        status: 403,
        body: { code: 'ALEXA_SCOPE_REQUIRED', error: 'Forbidden' },
        namespace: 'Alexa',
        type: 'INSUFFICIENT_PERMISSIONS',
      },
    ];

    for (const c of cases) {
      const handler = createHandler({
        env: defaultEnv(),
        fetchImpl: () => Promise.resolve(jsonResponse(c.body, c.status)),
      });
      const res = await handler(acceptGrantDirective());
      assert.equal(res.event.header.namespace, c.namespace);
      assert.equal(res.event.header.name, 'ErrorResponse');
      assert.equal(res.event.payload.type, c.type);
    }

    const timeoutHandler = createHandler({
      env: defaultEnv(),
      timeoutMs: 25,
      fetchImpl: (_input, init) => {
        const { promise, reject } = Promise.withResolvers<Response>();
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('timed out');
          err.name = 'TimeoutError';
          reject(err);
        });
        return promise;
      },
    });
    const timeoutRes = await timeoutHandler(acceptGrantDirective());
    assert.equal(timeoutRes.event.header.namespace, 'Alexa.Authorization');
    assert.equal(timeoutRes.event.header.name, 'ErrorResponse');
    assert.equal(timeoutRes.event.payload.type, 'ACCEPT_GRANT_FAILED');
  });

  it('maps every API error code and bare HTTP status fallback', async () => {
    const cases: {
      status: number;
      body: Record<string, unknown>;
      expectedType: string;
      extraKey?: string;
      extraVal?: string;
    }[] = [
      { status: 404, body: { code: 'ALEXA_DISABLED' }, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 400, body: { code: 'INVALID_REQUEST' }, expectedType: 'INVALID_DIRECTIVE' },
      { status: 400, body: {}, expectedType: 'INVALID_DIRECTIVE' },
      {
        status: 401,
        body: { code: 'TOKEN_EXPIRED' },
        expectedType: 'EXPIRED_AUTHORIZATION_CREDENTIAL',
      },
      {
        status: 401,
        body: { code: 'TOKEN_INVALID' },
        expectedType: 'INVALID_AUTHORIZATION_CREDENTIAL',
      },
      { status: 401, body: {}, expectedType: 'INVALID_AUTHORIZATION_CREDENTIAL' },
      {
        status: 403,
        body: { code: 'STEP_UP_REQUIRED' },
        expectedType: 'INSUFFICIENT_PERMISSIONS',
      },
      { status: 403, body: { code: 'BUZZ_DISABLED' }, expectedType: 'INSUFFICIENT_PERMISSIONS' },
      {
        status: 403,
        body: { code: 'RELAY_NOT_GRANTED' },
        expectedType: 'INSUFFICIENT_PERMISSIONS',
      },
      {
        status: 403,
        body: { code: 'ALEXA_SCOPE_REQUIRED' },
        expectedType: 'INSUFFICIENT_PERMISSIONS',
      },
      { status: 403, body: {}, expectedType: 'INSUFFICIENT_PERMISSIONS' },
      { status: 404, body: { code: 'ENDPOINT_NOT_FOUND' }, expectedType: 'NO_SUCH_ENDPOINT' },
      { status: 404, body: {}, expectedType: 'NO_SUCH_ENDPOINT' },
      { status: 409, body: { code: 'GATE_BUSY' }, expectedType: 'ENDPOINT_BUSY' },
      {
        status: 409,
        body: { code: 'LIVE_RELAYS_UNAVAILABLE' },
        expectedType: 'ENDPOINT_CONTROL_UNAVAILABLE',
        extraKey: 'reason',
        extraVal: 'UNKNOWN',
      },
      {
        status: 409,
        body: { code: 'RELAY_ACTIVE' },
        expectedType: 'NOT_SUPPORTED_IN_CURRENT_MODE',
        extraKey: 'currentDeviceMode',
        extraVal: 'OTHER',
      },
      { status: 429, body: { code: 'RATE_LIMIT_EXCEEDED' }, expectedType: 'RATE_LIMIT_EXCEEDED' },
      { status: 429, body: {}, expectedType: 'RATE_LIMIT_EXCEEDED' },
      { status: 503, body: { code: 'BRIDGE_OFFLINE' }, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 502, body: { code: 'GATE_ERROR' }, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 504, body: { code: 'UNLOCK_TIMEOUT' }, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 504, body: { code: 'UNLOCK_UNCONFIRMED' }, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 502, body: {}, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 503, body: {}, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 504, body: {}, expectedType: 'ENDPOINT_UNREACHABLE' },
      { status: 500, body: {}, expectedType: 'INTERNAL_ERROR' },
    ];

    for (const c of cases) {
      const handler = createHandler({
        env: defaultEnv(),
        fetchImpl: () => Promise.resolve(jsonResponse(c.body, c.status)),
      });
      const res = await handler(unlockDirective());
      assert.equal(
        res.event.payload.type,
        c.expectedType,
        `status=${c.status} code=${String(c.body.code)}`,
      );
      if (c.extraKey) {
        assert.equal(res.event.payload[c.extraKey], c.extraVal);
      }
      assert.equal(typeof res.event.payload.message, 'string');
    }
  });

  it('aborts on timeout and never retries /unlock', async () => {
    let attempts = 0;
    const handler = createHandler({
      env: defaultEnv(),
      timeoutMs: 25,
      fetchImpl: (_input, init) => {
        attempts += 1;
        const { promise, reject } = Promise.withResolvers<Response>();
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('timed out');
          err.name = 'TimeoutError';
          reject(err);
        });
        return promise;
      },
    });

    const res = await handler(unlockDirective());
    assert.equal(attempts, 1);
    assert.equal(res.event.payload.type, 'ENDPOINT_UNREACHABLE');
  });

  it('aborts when 200 response body stalls and never retries /unlock', async () => {
    let attempts = 0;
    const handler = createHandler({
      env: defaultEnv(),
      timeoutMs: 25,
      fetchImpl: (_input, init) => {
        attempts += 1;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('timed out');
              err.name = 'TimeoutError';
              controller.error(err);
            });
          },
        });
        return Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      },
    });

    const res = await handler(unlockDirective());
    assert.equal(attempts, 1);
    assert.equal(res.event.payload.type, 'ENDPOINT_UNREACHABLE');
  });

  it('validates payloadVersion, unsupported directives, missing tokens, and API base URL', async () => {
    const handler = createHandler({
      env: defaultEnv(),
      fetchImpl: () => Promise.resolve(jsonResponse({})),
    });

    const badVersion = await handler({
      directive: {
        header: {
          namespace: 'Alexa.Discovery',
          name: 'Discover',
          payloadVersion: '2',
          messageId: 'm1',
        },
        payload: { scope: { token: TOKEN } },
      },
    });
    assert.equal(badVersion.event.payload.type, 'INVALID_DIRECTIVE');

    const unsupported = await handler({
      directive: {
        header: {
          namespace: 'Alexa.PowerController',
          name: 'TurnOn',
          payloadVersion: '3',
          messageId: 'm2',
        },
        endpoint: { scope: { token: TOKEN }, endpointId: ENDPOINT_ID },
        payload: {},
      },
    });
    assert.equal(unsupported.event.payload.type, 'INVALID_DIRECTIVE');

    const missingToken = await handler(unlockDirective({ token: undefined }));
    assert.equal(missingToken.event.payload.type, 'INVALID_AUTHORIZATION_CREDENTIAL');

    for (const badUrl of [undefined, 'http://gate.example.com', 'https://gate.example.com/']) {
      const badEnvHandler = createHandler({
        env: defaultEnv({ DOORKING_API_BASE_URL: badUrl }),
      });
      const res = await badEnvHandler(discoverDirective());
      assert.equal(res.event.payload.type, 'INTERNAL_ERROR');
    }
  });

  it('never leaks tokens, phone numbers, or raw upstream text in logs or error payloads', async () => {
    const captured: string[] = [];
    const origWarn = console.warn;
    const origError = console.error;
    console.warn = (...args: unknown[]) => captured.push(args.map(String).join(' '));
    console.error = (...args: unknown[]) => captured.push(args.map(String).join(' '));

    try {
      const handler = createHandler({
        env: defaultEnv(),
        fetchImpl: () =>
          Promise.resolve(
            jsonResponse(
              {
                error: `Upstream failure for gate ${PHONE} with token ${TOKEN}`,
                code: 'GATE_ERROR',
              },
              502,
            ),
          ),
      });

      const res = await handler(unlockDirective());
      assert.equal(res.event.payload.type, 'ENDPOINT_UNREACHABLE');
      const serialized = `${JSON.stringify(res)}\n${captured.join('\n')}`;
      assert.equal(serialized.includes(TOKEN), false);
      assert.equal(serialized.includes(PHONE), false);
    } finally {
      console.warn = origWarn;
      console.error = origError;
    }
  });
});
