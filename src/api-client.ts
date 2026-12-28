import type { ApiErrorInfo } from './errors.ts';

export const DEFAULT_API_TIMEOUT_MS = 6800;

export type AlexaRegion = 'na' | 'eu' | 'fe';

const AWS_REGION_MAP: Readonly<Record<string, AlexaRegion>> = {
  'us-east-1': 'na',
  'eu-west-1': 'eu',
  'us-west-2': 'fe',
};

const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]*$/;

export interface ApiSuccess<T> {
  ok: true;
  status: number;
  data: T;
}

export interface ApiFailure {
  ok: false;
  error: ApiErrorInfo;
}

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

export interface ApiRequestOptions {
  baseUrl: string;
  path: string;
  method: 'GET' | 'POST';
  token: string;
  body?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function validateApiBaseUrl(raw: string | undefined): string | null {
  if (!raw || raw.endsWith('/')) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' ||
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      parsed.username !== '' ||
      parsed.password !== ''
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function mapAwsRegion(awsRegion: string | undefined): AlexaRegion | null {
  if (!awsRegion || !Object.hasOwn(AWS_REGION_MAP, awsRegion)) return null;
  return AWS_REGION_MAP[awsRegion] ?? null;
}

function extractSafeErrorCode(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return undefined;
  }
  const code = (payload as Record<string, unknown>).code;
  if (typeof code === 'string' && ERROR_CODE_RE.test(code)) {
    return code;
  }
  return undefined;
}

function parseJsonSafe(text: string): { ok: true; value: unknown } | { ok: false } {
  if (!text.trim()) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export async function callDoorkingApi(options: ApiRequestOptions): Promise<ApiResult<unknown>> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_API_TIMEOUT_MS;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
    Accept: 'application/json',
  };
  const init: RequestInit = {
    method: options.method,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (options.method === 'POST') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body ?? {});
  }

  let res: Response;
  let text: string;
  try {
    res = await fetchFn(`${options.baseUrl}${options.path}`, init);
    text = await res.text();
  } catch (err) {
    return {
      ok: false,
      error: {
        kind:
          err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
            ? 'timeout'
            : 'network',
        status: 0,
      },
    };
  }

  const parsed = parseJsonSafe(text);
  if (!res.ok) {
    return {
      ok: false,
      error: {
        kind: 'http',
        status: res.status,
        ...(parsed.ok ? { code: extractSafeErrorCode(parsed.value) } : {}),
      },
    };
  }
  if (!parsed.ok) {
    return {
      ok: false,
      error: {
        kind: 'invalid_json',
        status: res.status,
      },
    };
  }
  return { ok: true, status: res.status, data: parsed.value };
}
