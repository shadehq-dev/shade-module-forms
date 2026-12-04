import type { ServiceContext } from '@shadestack/module-sdk/server'
import { createHash } from 'node:crypto'
import { newChallenge } from '../../server/altcha.ts'
import { submitForm } from '../../server/submit.ts'

/** The answer a visitor's browser sends to a fresh challenge of this instance (batch FO7, ALTCHA), worked out here. */
export async function solvedChallenge(ctx: Pick<ServiceContext, 'vault'>): Promise<string> {
  const challenge = await newChallenge(ctx)
  // Worked out as a browser does (SHA-256 of salt and number), at node's speed so the tests stay quick.
  for (let number = 0; number <= (challenge.maxnumber ?? 0); number++) {
    if (createHash('sha256').update(`${challenge.salt}${number}`).digest('hex') === challenge.challenge) {
      return btoa(JSON.stringify({ algorithm: challenge.algorithm, challenge: challenge.challenge, number, salt: challenge.salt, signature: challenge.signature }))
    }
  }
  throw new Error('The challenge has no solution')
}

/** `submitForm` as a visitor's browser sends it: with a solved challenge. */
export async function submitSolved(ctx: ServiceContext, input: Record<string, unknown>, meta: { ip: string | null }): ReturnType<typeof submitForm> {
  return submitForm(ctx, { ...input, altcha: await solvedChallenge(ctx) }, meta)
}
