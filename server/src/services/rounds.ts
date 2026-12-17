import { now } from '../db.js';
import { fail } from '../errors.js';
import { HOUR } from '../http/input.js';

/* ---------- Send a review / a new version ---------- */

export function validDue(dueAt: any) {
  const d = Number(dueAt);
  if (!d || d < now() + HOUR - 60e3) fail(400, 'The feedback due date must be at least 1 hour from now');
  return d;
}
