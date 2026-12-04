import { lt } from 'drizzle-orm'
import { visitorKey, type ServiceContext } from '@shadestack/module-sdk/server'
import { createChallenge, extractParams, verifySolution } from 'altcha-lib/v1'
import { formsChallenges } from './forms.sql.ts'

/*
 * Bot protection with ALTCHA (batch FO7, Dimitri: self-hosted proof-of-work, no outside service): a form's page asks
 * `GET /challenge` before it sends, the visitor's browser works out the answer (SHADE's own solver, in the island
 * runtime and `@shadestack/client/challenge`), and `submitForm` takes the form only with a good answer that was not
 * used before. A bot pays in CPU time for every submission; a person waits well under a second.
 */

/** How long a challenge may be answered: a person fills in a form in this time. */
export const CHALLENGE_LIFETIME_MS = 30 * 60_000
/** The work: at most this many hashes, half of it on average: well under a second in a browser, real cost for a bot. */
export const CHALLENGE_MAX_NUMBER = 20_000

/**
 * The key the challenges are signed with: a keyed hash of SHADE's own secret, never stored or sent, the same in every
 * container. A new APP_SECRET makes the challenges out before it unanswerable, which only asks a visitor once more.
 */
function hmacKey(ctx: Pick<ServiceContext, 'vault'>): string {
  const key = visitorKey(ctx, 'forms.challenge', 'altcha-hmac-key')
  if (!key) throw new Error('Forms need the vault (APP_SECRET) to sign their challenges')
  return key
}

/** A new challenge, signed and running out in `CHALLENGE_LIFETIME_MS`. */
export function newChallenge(ctx: Pick<ServiceContext, 'vault'>, now = new Date()): ReturnType<typeof createChallenge> {
  return createChallenge({ hmacKey: hmacKey(ctx), maxNumber: CHALLENGE_MAX_NUMBER, expires: new Date(now.getTime() + CHALLENGE_LIFETIME_MS) })
}

/**
 * Whether `payload` answers a challenge this instance gave, still in time, for the first time. Each answered
 * challenge is kept until it would have run out, so it can't be sent again; the run-out ones go at the same time.
 */
export async function challengeAnswered(ctx: Pick<ServiceContext, 'db' | 'vault'>, payload: string | undefined, now = new Date()): Promise<boolean> {
  if (!payload) return false
  const good = await verifySolution(payload, hmacKey(ctx), true).catch(() => false)
  if (!good) return false
  const { salt, expires } = parsedPayload(payload)
  if (!salt) return false
  await ctx.db.delete(formsChallenges).where(lt(formsChallenges.expiresAt, now))
  const kept = await ctx.db.insert(formsChallenges)
    .values({ salt, expiresAt: expires ?? new Date(now.getTime() + CHALLENGE_LIFETIME_MS) })
    .onConflictDoNothing()
    .returning({ salt: formsChallenges.salt })
  return kept.length > 0
}

/** The salt of an answer (`verifySolution` checked it), and when its challenge runs out (the salt's `expires`). */
function parsedPayload(payload: string): { salt: string | null, expires: Date | null } {
  try {
    const parsed = JSON.parse(atob(payload)) as { salt?: unknown }
    if (typeof parsed.salt !== 'string') return { salt: null, expires: null }
    const seconds = Number(extractParams(payload).expires)
    return { salt: parsed.salt, expires: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null }
  } catch {
    return { salt: null, expires: null }
  }
}
