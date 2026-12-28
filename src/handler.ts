import { randomUUID } from 'node:crypto';
import {
  callDoorkingApi,
  DEFAULT_API_TIMEOUT_MS,
  mapAwsRegion,
  validateApiBaseUrl,
  type ApiFailure,
} from './api-client.ts';
import {
  buildErrorResponse,
  mapApiErrorToAlexa,
  type AlexaContextProperty,
  type AlexaErrorContext,
  type AlexaResponseEnvelope,
} from './errors.ts';

export interface HandlerOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => string;
}

interface ParsedDirective {
  namespace: string;
  name: string;
  messageId?: string;
  correlationToken?: string;
  payload: Record<string, unknown>;
  endpoint?: Record<string, unknown>;
  endpointId?: string;
}

interface DoorKingEndpoint {
  endpointId: string;
  friendlyName: string;
  description: string;
  manufacturerName: string;
  proactivelyReported: boolean;
}

const DEFAULT_DEFERRAL_SECONDS = 15;
const UNCERTAINTY_MS = 1000;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractScopeToken(
  container: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  if (!container) return undefined;
  const scope = asRecord(container[key]);
  return scope ? nonEmptyString(scope.token) : undefined;
}

function parseDirective(event: unknown): ParsedDirective | null {
  const root = asRecord(event);
  const directive = root ? asRecord(root.directive) : null;
  const header = directive ? asRecord(directive.header) : null;
  if (!directive || !header || header.payloadVersion !== '3') return null;

  const namespace = nonEmptyString(header.namespace);
  const name = nonEmptyString(header.name);
  if (!namespace || !name) return null;

  const endpoint = asRecord(directive.endpoint) ?? undefined;
  return {
    namespace,
    name,
    messageId: nonEmptyString(header.messageId),
    correlationToken: nonEmptyString(header.correlationToken),
    payload: asRecord(directive.payload) ?? {},
    endpoint,
    endpointId: endpoint ? nonEmptyString(endpoint.endpointId) : undefined,
  };
}

function isLockState(value: unknown): value is 'LOCKED' | 'UNLOCKED' {
  return value === 'LOCKED' || value === 'UNLOCKED';
}

function buildStateProperties(
  lockState: 'LOCKED' | 'UNLOCKED',
  reachable: boolean,
  timeOfSample: string,
): AlexaContextProperty[] {
  return [
    {
      namespace: 'Alexa.LockController',
      name: 'lockState',
      value: lockState,
      timeOfSample,
      uncertaintyInMilliseconds: UNCERTAINTY_MS,
    },
    {
      namespace: 'Alexa.EndpointHealth',
      name: 'connectivity',
      value: { value: reachable ? 'OK' : 'UNREACHABLE' },
      timeOfSample,
      uncertaintyInMilliseconds: UNCERTAINTY_MS,
    },
  ];
}

function buildEndpointStateResponse(
  name: 'Response' | 'StateReport',
  endpointId: string,
  correlationToken: string | undefined,
  lockState: 'LOCKED' | 'UNLOCKED',
  reachable: boolean,
  timeOfSample: string,
): AlexaResponseEnvelope {
  return {
    event: {
      header: {
        namespace: 'Alexa',
        name,
        messageId: randomUUID(),
        ...(correlationToken ? { correlationToken } : {}),
        payloadVersion: '3',
      },
      endpoint: { endpointId },
      payload: {},
    },
    context: {
      properties: buildStateProperties(lockState, reachable, timeOfSample),
    },
  };
}

function parseEndpoint(raw: unknown): DoorKingEndpoint | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const endpointId = nonEmptyString(rec.endpointId);
  const friendlyName = nonEmptyString(rec.friendlyName);
  const description = nonEmptyString(rec.description);
  const manufacturerName = nonEmptyString(rec.manufacturerName);
  if (
    !endpointId ||
    !friendlyName ||
    !description ||
    !manufacturerName ||
    typeof rec.proactivelyReported !== 'boolean'
  ) {
    return null;
  }
  return {
    endpointId,
    friendlyName,
    description,
    manufacturerName,
    proactivelyReported: rec.proactivelyReported,
  };
}

function toDiscoveryEndpoint(endpoint: DoorKingEndpoint): Record<string, unknown> {
  return {
    endpointId: endpoint.endpointId,
    manufacturerName: endpoint.manufacturerName,
    friendlyName: endpoint.friendlyName,
    description: endpoint.description,
    displayCategories: ['SMARTLOCK'],
    additionalAttributes: {
      manufacturer: endpoint.manufacturerName,
      model: 'DoorKing Gate Manager',
    },
    cookie: {},
    capabilities: [
      {
        type: 'AlexaInterface',
        interface: 'Alexa.LockController',
        version: '3',
        properties: {
          supported: [{ name: 'lockState' }],
          proactivelyReported: endpoint.proactivelyReported,
          retrievable: true,
        },
      },
      {
        type: 'AlexaInterface',
        interface: 'Alexa.EndpointHealth',
        version: '3',
        properties: {
          supported: [{ name: 'connectivity' }],
          proactivelyReported: false,
          retrievable: true,
        },
      },
      {
        type: 'AlexaInterface',
        interface: 'Alexa',
        version: '3',
      },
    ],
  };
}

function logApiFailure(directiveKey: string, failure: ApiFailure): void {
  const code = failure.error.code ?? failure.error.kind;
  console.warn(
    `Alexa directive ${directiveKey} failed: status=${failure.error.status} code=${code}`,
  );
}

export function createHandler(
  options: HandlerOptions = {},
): (event: unknown) => Promise<AlexaResponseEnvelope> {
  const fetchImpl = options.fetchImpl;
  const timeoutMs = options.timeoutMs ?? DEFAULT_API_TIMEOUT_MS;
  const now = options.now ?? (() => new Date().toISOString());

  return async (event: unknown): Promise<AlexaResponseEnvelope> => {
    const directive = parseDirective(event);
    if (!directive) {
      return buildErrorResponse('INVALID_DIRECTIVE', 'Unsupported or invalid directive.');
    }

    const directiveKey = `${directive.namespace}.${directive.name}`;
    const errCtx: AlexaErrorContext = {
      correlationToken: directive.correlationToken,
      endpointId: directive.endpointId,
    };
    const env = options.env ?? process.env;

    const getBaseUrl = (): string | null => validateApiBaseUrl(env.DOORKING_API_BASE_URL);
    const missingToken = (): AlexaResponseEnvelope =>
      buildErrorResponse(
        'INVALID_AUTHORIZATION_CREDENTIAL',
        'Missing authorization token.',
        errCtx,
      );
    const configError = (): AlexaResponseEnvelope => {
      console.error(`Alexa directive ${directiveKey} failed: invalid DOORKING_API_BASE_URL`);
      return buildErrorResponse(
        'INTERNAL_ERROR',
        'Skill backend is not properly configured.',
        errCtx,
      );
    };

    switch (directiveKey) {
      case 'Alexa.Discovery.Discover': {
        const token = extractScopeToken(directive.payload, 'scope');
        if (!token) return missingToken();
        const baseUrl = getBaseUrl();
        if (!baseUrl) return configError();

        const res = await callDoorkingApi({
          baseUrl,
          path: '/api/alexa/endpoints',
          method: 'GET',
          token,
          fetchImpl,
          timeoutMs,
        });
        if (!res.ok) {
          logApiFailure(directiveKey, res);
          return mapApiErrorToAlexa(res.error, errCtx);
        }
        const data = asRecord(res.data);
        const rawList = data && Array.isArray(data.endpoints) ? data.endpoints : null;
        if (!rawList) {
          return buildErrorResponse('INTERNAL_ERROR', 'Invalid discovery response.', errCtx);
        }
        const endpoints: Record<string, unknown>[] = [];
        for (const item of rawList) {
          const parsed = parseEndpoint(item);
          if (parsed) endpoints.push(toDiscoveryEndpoint(parsed));
        }
        return {
          event: {
            header: {
              namespace: 'Alexa.Discovery',
              name: 'Discover.Response',
              payloadVersion: '3',
              messageId: randomUUID(),
            },
            payload: { endpoints },
          },
        };
      }

      case 'Alexa.LockController.Unlock': {
        const token = extractScopeToken(directive.endpoint, 'scope');
        if (!token) return missingToken();
        if (!directive.endpointId || !directive.messageId || !directive.correlationToken) {
          return buildErrorResponse(
            'INVALID_DIRECTIVE',
            'Unlock directive is missing required fields.',
            errCtx,
          );
        }
        const baseUrl = getBaseUrl();
        if (!baseUrl) return configError();

        const path = `/api/alexa/endpoints/${encodeURIComponent(directive.endpointId)}/unlock`;
        const res = await callDoorkingApi({
          baseUrl,
          path,
          method: 'POST',
          token,
          body: {
            directiveId: directive.messageId,
            correlationToken: directive.correlationToken,
          },
          fetchImpl,
          timeoutMs,
        });
        if (!res.ok) {
          logApiFailure(directiveKey, res);
          return mapApiErrorToAlexa(res.error, errCtx);
        }
        const data = asRecord(res.data);
        if (res.status === 202 && data?.status === 'deferred') {
          const deferral =
            typeof data.estimatedDeferralInSeconds === 'number'
              ? data.estimatedDeferralInSeconds
              : DEFAULT_DEFERRAL_SECONDS;
          return {
            event: {
              header: {
                namespace: 'Alexa',
                name: 'DeferredResponse',
                messageId: randomUUID(),
                correlationToken: directive.correlationToken,
                payloadVersion: '3',
              },
              endpoint: { endpointId: directive.endpointId },
              payload: { estimatedDeferralInSeconds: deferral },
            },
          };
        }
        if (res.status === 200 && data?.status === 'completed') {
          const timeOfSample = nonEmptyString(data.sampledAt) ?? now();
          return buildEndpointStateResponse(
            'Response',
            directive.endpointId,
            directive.correlationToken,
            'UNLOCKED',
            true,
            timeOfSample,
          );
        }
        return buildErrorResponse('INTERNAL_ERROR', 'Invalid unlock response.', errCtx);
      }

      case 'Alexa.LockController.Lock': {
        const token = extractScopeToken(directive.endpoint, 'scope');
        if (!token) return missingToken();
        if (!directive.endpointId) {
          return buildErrorResponse('INVALID_DIRECTIVE', 'Missing endpointId.', errCtx);
        }
        const baseUrl = getBaseUrl();
        if (!baseUrl) return configError();

        const path = `/api/alexa/endpoints/${encodeURIComponent(directive.endpointId)}/lock`;
        const res = await callDoorkingApi({
          baseUrl,
          path,
          method: 'POST',
          token,
          body: {},
          fetchImpl,
          timeoutMs,
        });
        if (!res.ok) {
          logApiFailure(directiveKey, res);
          return mapApiErrorToAlexa(res.error, errCtx);
        }
        const data = asRecord(res.data);
        if (res.status !== 200 || data?.status !== 'noop') {
          return buildErrorResponse('INTERNAL_ERROR', 'Invalid lock response.', errCtx);
        }
        const timeOfSample = nonEmptyString(data.sampledAt) ?? now();
        return buildEndpointStateResponse(
          'Response',
          directive.endpointId,
          directive.correlationToken,
          'LOCKED',
          true,
          timeOfSample,
        );
      }

      case 'Alexa.ReportState': {
        const token = extractScopeToken(directive.endpoint, 'scope');
        if (!token) return missingToken();
        if (!directive.endpointId) {
          return buildErrorResponse('INVALID_DIRECTIVE', 'Missing endpointId.', errCtx);
        }
        const baseUrl = getBaseUrl();
        if (!baseUrl) return configError();

        const path = `/api/alexa/endpoints/${encodeURIComponent(directive.endpointId)}/state`;
        const res = await callDoorkingApi({
          baseUrl,
          path,
          method: 'GET',
          token,
          fetchImpl,
          timeoutMs,
        });
        if (!res.ok) {
          logApiFailure(directiveKey, res);
          return mapApiErrorToAlexa(res.error, errCtx);
        }
        const data = asRecord(res.data);
        if (!data || !isLockState(data.lockState) || typeof data.reachable !== 'boolean') {
          return buildErrorResponse('INTERNAL_ERROR', 'Invalid state response.', errCtx);
        }
        const timeOfSample = nonEmptyString(data.sampledAt) ?? now();
        return buildEndpointStateResponse(
          'StateReport',
          directive.endpointId,
          directive.correlationToken,
          data.lockState,
          data.reachable,
          timeOfSample,
        );
      }

      case 'Alexa.Authorization.AcceptGrant': {
        const token = extractScopeToken(directive.payload, 'grantee');
        if (!token) return missingToken();
        const grant = asRecord(directive.payload.grant);
        const code = grant ? nonEmptyString(grant.code) : undefined;
        if (!code) {
          return buildErrorResponse('INVALID_DIRECTIVE', 'Missing grant code.', errCtx);
        }
        const region = mapAwsRegion(env.AWS_REGION);
        if (!region) {
          console.error(`Alexa directive ${directiveKey} failed: unsupported AWS_REGION`);
          return buildErrorResponse(
            'ACCEPT_GRANT_FAILED',
            'Unsupported AWS region for Alexa Event Gateway.',
            errCtx,
            undefined,
            'Alexa.Authorization',
          );
        }
        const baseUrl = getBaseUrl();
        if (!baseUrl) return configError();

        const res = await callDoorkingApi({
          baseUrl,
          path: '/api/alexa/accept-grant',
          method: 'POST',
          token,
          body: { code, region },
          fetchImpl,
          timeoutMs,
        });
        if (!res.ok) {
          logApiFailure(directiveKey, res);
          return mapApiErrorToAlexa(res.error, { ...errCtx, acceptGrant: true });
        }
        if (res.status !== 200 || asRecord(res.data)?.ok !== true) {
          return buildErrorResponse(
            'ACCEPT_GRANT_FAILED',
            'Failed to accept authorization grant.',
            errCtx,
            undefined,
            'Alexa.Authorization',
          );
        }
        return {
          event: {
            header: {
              namespace: 'Alexa.Authorization',
              name: 'AcceptGrant.Response',
              messageId: randomUUID(),
              payloadVersion: '3',
            },
            payload: {},
          },
        };
      }

      default:
        return buildErrorResponse('INVALID_DIRECTIVE', 'Unsupported directive.', errCtx);
    }
  };
}
