import { randomUUID } from 'node:crypto';

export type AlexaErrorType =
  | 'ACCEPT_GRANT_FAILED'
  | 'ENDPOINT_BUSY'
  | 'ENDPOINT_CONTROL_UNAVAILABLE'
  | 'ENDPOINT_UNREACHABLE'
  | 'EXPIRED_AUTHORIZATION_CREDENTIAL'
  | 'INSUFFICIENT_PERMISSIONS'
  | 'INTERNAL_ERROR'
  | 'INVALID_AUTHORIZATION_CREDENTIAL'
  | 'INVALID_DIRECTIVE'
  | 'NO_SUCH_ENDPOINT'
  | 'NOT_SUPPORTED_IN_CURRENT_MODE'
  | 'RATE_LIMIT_EXCEEDED';

export interface AlexaHeader {
  namespace: string;
  name: string;
  messageId: string;
  payloadVersion: '3';
  correlationToken?: string;
}

export interface AlexaResponseEnvelope {
  event: {
    header: AlexaHeader;
    endpoint?: {
      endpointId: string;
    };
    payload: Record<string, unknown>;
  };
  context?: {
    properties: AlexaContextProperty[];
  };
}

export interface AlexaContextProperty {
  namespace: string;
  name: string;
  value: unknown;
  timeOfSample: string;
  uncertaintyInMilliseconds: number;
}

export interface ApiErrorInfo {
  kind: 'http' | 'timeout' | 'network' | 'invalid_json';
  status: number;
  code?: string;
}

export interface AlexaErrorContext {
  correlationToken?: string;
  endpointId?: string;
  acceptGrant?: boolean;
}

interface ErrorMapping {
  type: AlexaErrorType;
  message: string;
  extra?: Record<string, unknown>;
}

const CODE_MAPPINGS: Readonly<Record<string, ErrorMapping>> = {
  ALEXA_DISABLED: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'Alexa integration is disabled.',
  },
  INVALID_REQUEST: {
    type: 'INVALID_DIRECTIVE',
    message: 'The directive request was invalid.',
  },
  TOKEN_EXPIRED: {
    type: 'EXPIRED_AUTHORIZATION_CREDENTIAL',
    message: 'The access token has expired.',
  },
  TOKEN_INVALID: {
    type: 'INVALID_AUTHORIZATION_CREDENTIAL',
    message: 'The access token is invalid or has been revoked.',
  },
  STEP_UP_REQUIRED: {
    type: 'INSUFFICIENT_PERMISSIONS',
    message: 'Additional verification is required to control this gate.',
  },
  BUZZ_DISABLED: {
    type: 'INSUFFICIENT_PERMISSIONS',
    message: 'Remote gate opening is disabled.',
  },
  RELAY_NOT_GRANTED: {
    type: 'INSUFFICIENT_PERMISSIONS',
    message: 'This entrance is not authorized for Alexa.',
  },
  ALEXA_SCOPE_REQUIRED: {
    type: 'INSUFFICIENT_PERMISSIONS',
    message: 'This credential is not permitted for Alexa access.',
  },
  ENDPOINT_NOT_FOUND: {
    type: 'NO_SUCH_ENDPOINT',
    message: 'The requested gate entrance could not be found.',
  },
  GATE_BUSY: {
    type: 'ENDPOINT_BUSY',
    message: 'The gate is currently busy. Please try again shortly.',
  },
  LIVE_RELAYS_UNAVAILABLE: {
    type: 'ENDPOINT_CONTROL_UNAVAILABLE',
    message: 'Live gate control is unavailable for this entrance.',
    extra: { reason: 'UNKNOWN' },
  },
  RELAY_ACTIVE: {
    type: 'NOT_SUPPORTED_IN_CURRENT_MODE',
    message: 'The gate is already active and cannot be locked manually.',
    extra: { currentDeviceMode: 'OTHER' },
  },
  RATE_LIMIT_EXCEEDED: {
    type: 'RATE_LIMIT_EXCEEDED',
    message: 'Too many requests. Please wait before trying again.',
  },
  BRIDGE_OFFLINE: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'The gate controller is offline.',
  },
  GATE_ERROR: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'Unable to communicate with the gate.',
  },
  UNLOCK_TIMEOUT: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'The gate did not respond in time.',
  },
  UNLOCK_UNCONFIRMED: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'The gate response could not be confirmed.',
  },
};

const STATUS_MAPPINGS: Readonly<Record<number, ErrorMapping>> = {
  400: {
    type: 'INVALID_DIRECTIVE',
    message: 'The directive request was invalid.',
  },
  401: {
    type: 'INVALID_AUTHORIZATION_CREDENTIAL',
    message: 'The access token is invalid or has been revoked.',
  },
  403: {
    type: 'INSUFFICIENT_PERMISSIONS',
    message: 'Insufficient permissions for this gate entrance.',
  },
  404: {
    type: 'NO_SUCH_ENDPOINT',
    message: 'The requested gate entrance could not be found.',
  },
  429: {
    type: 'RATE_LIMIT_EXCEEDED',
    message: 'Too many requests. Please wait before trying again.',
  },
  502: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'Unable to communicate with the gate.',
  },
  503: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'The gate service is temporarily unavailable.',
  },
  504: {
    type: 'ENDPOINT_UNREACHABLE',
    message: 'The gate did not respond in time.',
  },
};

const INTERNAL_ERROR_MAPPING: ErrorMapping = {
  type: 'INTERNAL_ERROR',
  message: 'An internal error occurred while processing the request.',
};

const ACCEPT_GRANT_FAILED_MAPPING: ErrorMapping = {
  type: 'ACCEPT_GRANT_FAILED',
  message: 'Failed to accept authorization grant.',
};

export function buildErrorResponse(
  type: AlexaErrorType,
  message: string,
  context: AlexaErrorContext = {},
  extra?: Record<string, unknown>,
  namespace: 'Alexa' | 'Alexa.Authorization' = 'Alexa',
): AlexaResponseEnvelope {
  const header: AlexaHeader = {
    namespace,
    name: 'ErrorResponse',
    messageId: randomUUID(),
    payloadVersion: '3',
    ...(context.correlationToken ? { correlationToken: context.correlationToken } : {}),
  };

  return {
    event: {
      header,
      ...(namespace === 'Alexa' && context.endpointId
        ? { endpoint: { endpointId: context.endpointId } }
        : {}),
      payload: {
        type,
        message,
        ...(extra ?? {}),
      },
    },
  };
}

function resolveErrorMapping(error: ApiErrorInfo): ErrorMapping {
  if (error.kind === 'timeout') {
    return {
      type: 'ENDPOINT_UNREACHABLE',
      message: 'The gate did not respond in time.',
    };
  }
  if (error.kind === 'network') {
    return {
      type: 'ENDPOINT_UNREACHABLE',
      message: 'Unable to reach the gate server.',
    };
  }
  if (error.kind === 'invalid_json') {
    return INTERNAL_ERROR_MAPPING;
  }
  if (error.code && Object.hasOwn(CODE_MAPPINGS, error.code)) {
    const mapped = CODE_MAPPINGS[error.code];
    if (mapped) return mapped;
  }
  if (Object.hasOwn(STATUS_MAPPINGS, error.status)) {
    const mapped = STATUS_MAPPINGS[error.status];
    if (mapped) return mapped;
  }
  return INTERNAL_ERROR_MAPPING;
}

export function mapApiErrorToAlexa(
  error: ApiErrorInfo,
  context: AlexaErrorContext = {},
): AlexaResponseEnvelope {
  if (context.acceptGrant && (error.kind !== 'http' || error.status >= 500)) {
    return buildErrorResponse(
      ACCEPT_GRANT_FAILED_MAPPING.type,
      ACCEPT_GRANT_FAILED_MAPPING.message,
      context,
      undefined,
      'Alexa.Authorization',
    );
  }

  const mapped = resolveErrorMapping(error);
  return buildErrorResponse(mapped.type, mapped.message, context, mapped.extra);
}
