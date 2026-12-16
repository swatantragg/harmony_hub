// The lock on an account after repeated wrong passwords or passcodes.
//
// Every place that checks a password counts towards it and is stopped by it:
// the sign-in screen, the password screens, and the box that asks for the
// password again before something is destroyed. A guess is a guess wherever it
// is typed, and somebody holding a stolen session is typing it in the last two.

import { persist } from '../db.js';
import { LOGIN_LOCKOUT_SEC, LOGIN_MAX_FAILURES } from '../config.js';
import { notify, record } from './audit.js';

export const lockedUntil = (user) => (user?.lockedUntil ? Date.parse(user.lockedUntil) : 0);
export const isLocked = (user) => lockedUntil(user) > Date.now();

export const LOCKED_DETAIL = 'This account is temporarily locked after repeated wrong passwords. Try again shortly.';
/** What to tell the person about when, beside the 429. */
export const lockExtra = (user) => ({ retryAfterSec: Math.max(1, Math.ceil((lockedUntil(user) - Date.now()) / 1000)) });

export function registerFailure(user, req) {
  if (!user) return;
  user.failedLogins = Number(user.failedLogins ?? 0) + 1;
  if (user.failedLogins >= LOGIN_MAX_FAILURES) {
    user.lockedUntil = new Date(Date.now() + LOGIN_LOCKOUT_SEC * 1000).toISOString();
    user.failedLogins = 0;
    notify({
      audience: 'admin',
      category: 'security',
      level: 'warn',
      title: `${user.name}'s account was locked`,
      body: `${LOGIN_MAX_FAILURES} failed sign-in attempts in a row. It unlocks itself in ${Math.round(LOGIN_LOCKOUT_SEC / 60)} minutes.`,
      link: '/admin/people',
    });
    record({ ...req, user: { sub: user._id, name: user.name, role: 'system' } }, {
      action: 'AUTH_LOCKOUT', entity: 'user', entityId: user._id,
      label: `${user.name}'s account locked after repeated failures`,
      after: { until: user.lockedUntil },
    });
  }
  persist();
}

/** The right password was given: the wrong ones before it no longer count. */
export function clearFailures(user) {
  if (!user?.failedLogins) return;
  user.failedLogins = 0;
  persist();
}
