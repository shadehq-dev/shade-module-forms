import { and, count, eq, gt, isNotNull } from 'drizzle-orm'
import { composeModuleEmail, contactConfirmed, issueLink, messages, readSiteSettings, sendEmail, type LinkView, type Messages, type ModuleEmailTemplate, type ModuleLinks, type ServiceContext } from '@shadestack/module-sdk/server'
import type { Answer, PublishedForm } from '../shared/schema.ts'
import { formsSubmissions } from './forms.sql.ts'
import { answerText } from './notify.ts'

/*
 * The sender's confirmation (batch FO1; Dimitri, 18 November 2026): when a form asks for it, the address the sender
 * typed gets one email with a copy of what they sent, and, while that address is not confirmed yet, SHADE's link to
 * confirm it (decision 0002 point 24, EB3's signed links). Only after the spam check and the proof-of-work passed, at
 * most `CONFIRMATIONS_PER_HOUR` an hour per visitor and per address, so the form can't be used to send mail to
 * strangers; free text is cut to a preview and no link in it can be clicked. Never marketing. Its wording is an email
 * an admin may edit on SHADE's Messages screen (`forms.confirmation`); its texts are `emails.confirmation.…`.
 */

/** About three an hour per visitor key and per address (Dimitri). */
export const CONFIRMATIONS_PER_HOUR = 3
/** How much of a free-text answer the copy shows. */
export const PREVIEW_LENGTH = 200
/** How long the confirm link works. */
const CONFIRM_LINK_MS = 14 * 24 * 60 * 60_000
/** The link purpose (manifest part `links`). */
export const CONFIRM_PURPOSE = 'confirm-address'

/** The confirmation to the sender. */
export const CONFIRMATION: ModuleEmailTemplate = {
  placeholders: [{ name: 'form', required: true }, { name: 'siteName' }, { name: 'copy', required: true }, { name: 'confirm' }]
}

/**
 * Text no mail program turns into a link: `://` becomes `[:]//`, and the dots of anything that looks like an address
 * or a host (`example.org`, `ann@example.org`) become `[.]`. What the sender typed reads the same to them, but a
 * stranger's address put in a form can't become a link in their inbox.
 */
export function unlinked(text: string): string {
  return text
    .replace(/:\/\//g, '[:]//')
    .replace(/[\w-]+(?:\.[\w-]+)+/g, word => (/\.[a-z]{2,}/i.test(word) ? word.replace(/\./g, '[.]') : word))
}

/** An answer in the copy: a choice or a date as it is, free text cut to `PREVIEW_LENGTH`, nothing clickable. */
export function previewOf(answer: Answer, t: Messages['t']): string {
  const text = answerText(answer, key => t(key))
  const cut = (answer.kind === 'text' || answer.kind === 'textarea') && text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH).trimEnd()}…` : text
  return unlinked(cut)
}

/** Whether this submission may get a confirmation: fewer than the limit this hour from its visitor and to its address. */
async function withinLimit(ctx: ServiceContext, row: { ipHash: string | null, contactId: string | null }, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - 60 * 60_000)
  const counted = async (column: typeof formsSubmissions.ipHash | typeof formsSubmissions.contactId, value: string | null) => {
    if (!value) return 0
    const [found] = await ctx.db.select({ value: count() }).from(formsSubmissions)
      .where(and(eq(column, value), isNotNull(formsSubmissions.confirmationSentAt), gt(formsSubmissions.confirmationSentAt, since)))
    return found?.value ?? 0
  }
  return await counted(formsSubmissions.ipHash, row.ipHash) < CONFIRMATIONS_PER_HOUR && await counted(formsSubmissions.contactId, row.contactId) < CONFIRMATIONS_PER_HOUR
}

/**
 * Sends the sender's confirmation of a kept submission, when the limit allows (its form asked for one). Marks the
 * submission before it sends, so it counts for the next. Gives whether it was sent.
 */
export async function sendConfirmation(ctx: ServiceContext, form: PublishedForm, submission: { id: string, answers: readonly Answer[], language: string | null, contactId: string | null, ipHash: string | null }, now = new Date()): Promise<boolean> {
  const to = submission.answers.find(answer => answer.role === 'email' && typeof answer.value === 'string')?.value
  if (typeof to !== 'string' || !await withinLimit(ctx, submission, now)) return false
  const [marked] = await ctx.db.update(formsSubmissions).set({ confirmationSentAt: now })
    .where(eq(formsSubmissions.id, submission.id))
    .returning({ confirmed: contactConfirmed(formsSubmissions.contactId) })
  if (!marked) return false
  const site = await readSiteSettings(ctx.db)
  const language = submission.language ?? site.languages.default
  const m = await messages(ctx, language)
  const copy = submission.answers.map(answer => `${answer.label}:\n${previewOf(answer, m.t)}`).join('\n\n')
  let confirm = ''
  if (submission.contactId && !marked.confirmed) {
    const { url } = await issueLink(ctx, { purpose: CONFIRM_PURPOSE, subject: submission.id, expiresInMs: CONFIRM_LINK_MS, contactId: submission.contactId }, now)
    if (url) confirm = m.t('confirmation.link', { url })
  }
  const email = await composeModuleEmail(ctx, 'confirmation', language, { form: form.title, siteName: site.siteName, copy, confirm })
  await sendEmail(ctx, { ...email, to: [to] })
  return true
}

/** The confirm link's page, in the site's language: one button, then a thank-you. */
async function confirmView(ctx: ServiceContext, done: boolean): Promise<LinkView> {
  const language = (await readSiteSettings(ctx.db)).languages.default
  const m = await messages(ctx, language)
  return done
    ? { status: 'closed', language, title: m.t('links.confirm.doneTitle'), text: [m.t('links.confirm.done')] }
    : { status: 'open', language, title: m.t('links.confirm.title'), text: [m.t('links.confirm.ask')], action: { button: m.t('links.confirm.button') } }
}

/**
 * The confirm-your-address link (manifest part `links`): it names the contact, so using it confirms the address
 * (decision 0002 point 24.3); nothing else changes.
 */
export const LINK_PURPOSES: NonNullable<ModuleLinks['purposes']> = {
  [CONFIRM_PURPOSE]: {
    view: (ctx, link) => confirmView(ctx, link.left === 0),
    redeem: async (ctx, link) => {
      await link.use(ctx)
      return confirmView(ctx, true)
    }
  }
}
