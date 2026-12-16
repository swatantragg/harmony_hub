
const BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') || '/api';

let accessToken: string | null = null;
let stepUpTicket: string | null = null;
let stepUpUntil = 0;

export const auth = {
  get: () => accessToken,
  set: (t: string) => { accessToken = t; },
  clear: () => { accessToken = null; stepUpTicket = null; },
  // The server honours a password confirmation for a few minutes. Remembered
  // for longer than that, the box stopped asking while the server went on
  // refusing, and only reloading the page got anybody past it.
  setStepUp: (t: string, expiresInSec = 300) => {
    stepUpTicket = t;
    stepUpUntil = Date.now() + Math.max(0, expiresInSec - 15) * 1000;
  },
  clearStepUp: () => { stepUpTicket = null; },
  hasStepUp: () => Boolean(stepUpTicket) && Date.now() < stepUpUntil,
};

export class ApiError extends Error {
  status: number;
  title: string;
  stepUp: boolean;
  passcodeRequired: boolean;
  otpRequired: boolean;
  canResume: boolean;
  /**
   * The whole problem document. A 409 that offers a way forward — "this tag
   * already exists, confirm to merge" — carries the terms of that offer here,
   * and the caller needs them to put the choice to somebody.
   */
  details: Record<string, unknown>;
  constructor(status: number, title: string, detail: string, extra: Record<string, unknown> = {}) {
    super(detail || title);
    this.status = status;
    this.title = title;
    this.stepUp = Boolean(extra.stepUp);
    this.passcodeRequired = Boolean(extra.passcodeRequired);
    this.otpRequired = Boolean(extra.otpRequired);
    this.canResume = Boolean(extra.canResume);
    this.details = extra;
  }
}

/**
 * The CSRF cookie is readable by design — that is the whole double-submit
 * scheme. The server sets it on any safe request, so it is present by the time
 * anything is posted.
 */
function csrfToken(): string | null {
  const match = /(?:^|;\s*)gcloud\.csrf=([^;]+)/.exec(document.cookie);
  return match ? decodeURIComponent(match[1]) : null;
}

type Options = { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> };

let refreshing: Promise<boolean> | null = null;

// Set when the server says the day rolled over: the session is still recognised,
// it just needs today's passcode. The sign-in screen reads this to offer the
// one-field prompt instead of asking for a password again.
let dayExpired = false;
export const needsDailyPasscode = () => dayExpired;
export const clearDailyPasscodeFlag = () => { dayExpired = false; };

/**
 * One renewal at a time across every tab of this browser, where the browser can
 * arrange it. The tabs share one cookie, and each renewal spends it: two at
 * once — reopening a window with several tabs does it — and the slower one
 * presents a spent cookie, which the server has to read as a stolen one, and
 * signs the person out everywhere.
 */
const oneTabAtATime = <T>(run: () => Promise<T>): Promise<T> =>
  (typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('gcloud.refresh', run) as Promise<T>
    : run());

const askToRenew = () => {
  const token = csrfToken();
  return fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    credentials: 'same-origin',
    // Finished even if the page is reloaded or closed meanwhile: the answer
    // carries the cookie that replaces the one this spends.
    keepalive: true,
    headers: token ? { 'x-csrf-token': token } : {},
  });
};

async function refresh(): Promise<boolean> {
  if (!refreshing) {
    refreshing = oneTabAtATime(async () => {
      try {
        let res = await askToRenew();
        // Another tab got there in the same instant; the cookie is the new one now.
        if (res.status === 409) {
          await new Promise((r) => { setTimeout(r, 250); });
          res = await askToRenew();
        }
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (payload?.otpRequired) dayExpired = true;
          return false;
        }
        const payload = await res.json();
        accessToken = payload.accessToken;
        dayExpired = false;
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => { refreshing = null; }, 0);
      }
    });
  }
  return refreshing;
}

async function send(path: string, opts: Options): Promise<Response> {
  const csrf = csrfToken();
  return fetch(`${BASE}${path}`, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...(auth.hasStepUp() ? { 'x-step-up': stepUpTicket! } : {}),
      ...(csrf ? { 'x-csrf-token': csrf } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
    credentials: 'same-origin',
  });
}

/** A reply's body: null when there is none, undefined when it is not the JSON this API speaks — a proxy's own page, say. */
async function bodyOf(res: Response): Promise<any> {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return undefined; }
}

/** Whether a 401 only means the access token ran out, so renewing it and asking again is the answer. */
const onlyExpired = (path: string, payload: Record<string, unknown> | null | undefined) =>
  // Under /auth a 401 is as often a wrong password, and sending that twice
  // would count it twice. There the server has to say which it is.
  (path.startsWith('/auth') ? Boolean(payload?.tokenExpired) : !payload?.stepUp);

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  let res = await send(path, opts);
  if (res.status === 204) return undefined as T;
  let payload = await bodyOf(res);

  if (res.status === 401 && onlyExpired(path, payload) && await refresh()) {
    res = await send(path, opts);
    if (res.status === 204) return undefined as T;
    payload = await bodyOf(res);
  }

  if (!res.ok || payload === undefined) {
    if (payload?.stepUp) auth.clearStepUp();
    if (res.status === 401 && !path.startsWith('/auth') && !payload?.stepUp) {
      if (payload?.otpRequired) dayExpired = true;
      auth.clear();
      window.location.hash = '#/login';
    }
    throw new ApiError(
      res.status,
      payload?.title || 'Request failed',
      payload?.detail || (payload ? '' : `The server did not answer properly (${res.status}). Try again in a moment.`),
      payload || {},
    );
  }
  return payload as T;
}

/**
 * Confirms the password before something that cannot be undone. Null when it is
 * right; otherwise what to tell the person — a wrong password and a locked
 * account are not the same news.
 */
export async function stepUp(password: string): Promise<string | null> {
  try {
    const out = await api<{ ticket: string; expiresIn?: number }>('/auth/step-up', { method: 'POST', body: { password } });
    auth.setStepUp(out.ticket, out.expiresIn);
    return null;
  } catch (err) {
    if (!(err instanceof ApiError)) return 'That could not be checked. Try again.';
    if (err.details.tokenExpired || err.otpRequired) return 'Your session has ended. Sign in again first.';
    return err.status === 401 ? 'That is not the password for this account.' : err.message;
  }
}
export const resume = refresh;

// ── The daily passcode ──────────────────────────────────────────────────────

export interface OtpChallenge {
  otpToken: string;
  expiresIn: number;
  sentTo: string;
  name?: string;
  validUntil?: string;
  /** Only present on a development machine with no mail account configured. */
  devCode?: string;
}

/**
 * Asks for today's passcode against the session already in the cookie.
 * Returns null when there is nothing to resume — the person has to sign in
 * with their password.
 */
export async function requestResumePasscode(): Promise<OtpChallenge | null> {
  try {
    return await api<OtpChallenge>('/auth/otp/resume', { method: 'POST' });
  } catch {
    return null;
  }
}

export const resendPasscode = (otpToken: string) =>
  api<OtpChallenge>('/auth/otp/resend', { method: 'POST', body: { otpToken } });

export const googleSignInUrl = (email?: string) =>
  `${BASE}/auth/google${email ? `?email=${encodeURIComponent(email)}` : ''}`;
export async function downloadFile(
  path: string,
  fallbackName: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<void> {
  let res = await send(path, opts);
  if (res.status === 401) {
    if (await refresh()) res = await send(path, opts);
  }
  if (!res.ok) {
    const text = await res.text();
    let payload: Record<string, unknown> = {};
    try { payload = text ? JSON.parse(text) : {}; } catch {}
    throw new ApiError(
      res.status,
      String(payload.title || 'Export failed'),
      String(payload.detail || 'The server would not produce the file.'),
      payload,
    );
  }
  const disposition = res.headers.get('content-disposition') || '';
  const named = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
    ?? /filename="([^"]+)"/i.exec(disposition)?.[1];
  const filename = named ? decodeURIComponent(named) : fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const qs = (params: Record<string, unknown>) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    sp.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
};