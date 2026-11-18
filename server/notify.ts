import { composePluginEmail, languageGroups, messages, readSiteSettings, sendEmail, type PluginEmailTemplate, type ServiceContext } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import type { Answer, PublishedForm } from '../shared/schema.ts'

/*
 * The email to the addresses a form notifies (its `notify` field): the answers, with the sender's address as the
 * reply-to. Its wording is an email an admin may edit on SHADE's Messages screen (SHADE decision 0010 point 32), in the
 * Plugins group under `forms.submission`; its texts are `emails.submission.…` in `locales/`.
 */

/** The notification of a new submission. */
export const SUBMISSION: PluginEmailTemplate = {
  placeholders: [{ name: 'form', required: true }, { name: 'siteName' }, { name: 'answers', required: true }]
}

export const EMAIL_TEMPLATES = { submission: SUBMISSION }

const address = z.email().max(254)

/** The valid addresses of a form's `notify` field, separated by commas, semicolons or spaces. */
export function notifyAddresses(notify: string | null | undefined): string[] {
  return (notify ?? '').split(/[\s,;]+/).filter(entry => address.safeParse(entry).success)
}

/** An answer as a person reads it: a choice by its label, a checkbox as yes or no (`t`), an empty one as a dash. */
export function answerText(answer: Answer, t: (key: string) => string): string {
  if (answer.value === null || answer.value === '') return '—'
  if (typeof answer.value === 'boolean') return t(answer.value ? 'answers.yes' : 'answers.no')
  return answer.choice ?? String(answer.value)
}

/** Emails a submission to the form's addresses, in each recipient's own language (an editor's admin language, else the site's). */
export async function sendNotification(ctx: ServiceContext, form: PublishedForm, answers: readonly Answer[], to: readonly string[]): Promise<void> {
  const site = await readSiteSettings(ctx.db)
  const replyTo = answers.find(answer => answer.role === 'email' && typeof answer.value === 'string')?.value
    ?? answers.find(answer => answer.kind === 'email' && typeof answer.value === 'string')?.value
  for (const { language, to: recipients } of await languageGroups(ctx.db, to)) {
    const m = await messages(ctx, language)
    const text = answers.map(answer => `${answer.label}:\n${answerText(answer, key => m.t(key))}`).join('\n\n')
    const email = await composePluginEmail(ctx, 'submission', language, { form: form.title, siteName: site.siteName, answers: text })
    await sendEmail(ctx, { ...email, to: recipients, ...(typeof replyTo === 'string' ? { replyTo } : {}) })
  }
}
