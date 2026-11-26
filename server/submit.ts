import { eq } from 'drizzle-orm'
import {
  actAsPlugin,
  emit,
  findOrAddContact,
  getEntry,
  getEntryVersion,
  hasPublicAddress,
  inTransaction,
  isSpam,
  messages,
  notFound,
  parseInput,
  readSiteSettings,
  recordAudit,
  validation,
  visitorKey,
  type Messages,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import { SubmitInput, toPublishedForm, type Answer, type FormData, type PublishedForm, type PublishedFormField } from '../shared/schema.ts'
import { keepContract } from './contract.ts'
import { formsSubmissions } from './forms.sql.ts'
import { notifyAddresses, sendNotification } from './notify.ts'
import { tellChannels } from './channel.ts'
import { challengeAnswered } from './altcha.ts'
import { sendConfirmation } from './confirmation.ts'

/** A problem with one value, as VALIDATION carries it. */
type ValidationIssue = NonNullable<Parameters<typeof validation>[2]>[number]

/*
 * What visitors send (SHADE decision 0002 point 3, the forms plugin): only a published form, only its fields by key,
 * each value in its kind's one shape. Spam is dropped quietly; the IP is kept only as a keyed hash.
 */

/** The collection editors build forms in. */
export const FORMS = 'forms-forms'

/**
 * A form's published version: its fields in the default language (what is stored and emailed), its consent text in
 * every language of the site, where its submissions are emailed, and the version's id. NOT_FOUND for a draft or an
 * unknown form.
 */
export async function publishedForm(ctx: ServiceContext, id: string): Promise<{ form: PublishedForm, data: FormData, versionId: string, consents: string[], notify: string[] }> {
  const reader = actAsPlugin(ctx)
  const entry = await getEntry(reader, FORMS, id).catch(() => null)
  const versionId = entry?.meta.publishedVersionId
  if (!entry || !versionId) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  const site = await readSiteSettings(ctx.db)
  const versions = await Promise.all([site.languages.default, ...site.languages.others.map(other => other.code)]
    .map(locale => getEntryVersion(reader, FORMS, entry.id, versionId, { locale })))
  const data = versions[0]!.data as FormData
  const consents = versions.map(version => (version.data as FormData).consent?.trim()).filter((text): text is string => !!text)
  return { form: toPublishedForm(entry.id, data), data, versionId, consents, notify: notifyAddresses(data.notify) }
}

/** The message for a value its field's kind refuses, by key in the plugin's texts. */
const INVALID: Record<PublishedFormField['kind'], string> = {
  text: 'errors.tooLong',
  textarea: 'errors.tooLong',
  email: 'errors.invalidEmail',
  phone: 'errors.invalidPhone',
  number: 'errors.invalidNumber',
  date: 'errors.invalidDate',
  checkbox: 'errors.invalidChoice',
  select: 'errors.invalidChoice',
  radio: 'errors.invalidChoice'
}

/**
 * One field's answer, in its kind's shape (a choice by its key, a number as a number, a checkbox as a boolean); null
 * when left empty. Problems are collected in `issues`, in the page's language.
 */
export function answerOf(field: PublishedFormField, raw: unknown, issues: ValidationIssue[], m: Messages): Answer['value'] {
  const path = `values.${field.key}`
  const refuse = (key: string) => issues.push({ path, message: m.t(key), key: `forms.${key}` })
  if (field.kind === 'checkbox') {
    if (field.required && raw !== true) refuse('errors.required')
    return raw === true
  }
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) {
    if (field.required) refuse('errors.required')
    return null
  }
  if (field.kind === 'select' || field.kind === 'radio') {
    if (!field.choices.some(choice => choice.key === value)) refuse(INVALID[field.kind])
    return value
  }
  if (field.kind === 'number') {
    const number = Number(value.replace(',', '.'))
    if (value.length > 30 || !Number.isFinite(number)) refuse(INVALID.number)
    return number
  }
  const ok = {
    text: value.length <= 500,
    textarea: value.length <= 10_000,
    email: z.email().max(254).safeParse(value).success,
    phone: /^[+\d][\d\s()./-]{4,29}$/.test(value),
    date: z.iso.date().safeParse(value).success
  }[field.kind]
  if (!ok) refuse(INVALID[field.kind])
  return value
}

/**
 * A visitor sends a form. **Public**: no permission check; these are the protection:
 * - only published forms, and only their fields (other keys are ignored), each checked against its kind;
 * - the spam check (`isSpam`: honeypot, or filled in under 3 seconds) and the proof-of-work (`challengeAnswered`,
 *   ALTCHA, each answer once) → pretend success, store nothing; the route's rate limit per IP (`SPAM_CHECK_RATE_LIMIT`);
 * - a form with a consent checkbox refuses a submission without its text (VALIDATION on `consent`);
 * - only a keyed hash of the IP is kept.
 * The answer to the field with purpose `email` links the submission to a contact, unconfirmed until the person proves
 * the address (SHADE decision 0002 point 24). In the same transaction it emits `forms.submission.received`; the form's
 * addresses are emailed after the answer, which never waits for a mail server.
 */
export async function submitForm(ctx: ServiceContext, input: unknown, meta: { ip: string | null }): Promise<{ ok: true }> {
  const parsed = parseInput(SubmitInput, input)
  const { form, data, versionId, consents, notify } = await publishedForm(ctx, parsed.form)
  // A bot fills the hidden field, is too fast, or leaves out the time the form was open (the site always sends it); or
  // it didn't do the proof-of-work, or sends one answer twice (batch FO7, ALTCHA).
  if (isSpam(parsed) || !await challengeAnswered(ctx, parsed.altcha)) return { ok: true }

  const m = await messages(ctx, parsed.language ?? null)
  const issues: ValidationIssue[] = []
  // A form with a consent checkbox needs it ticked: the text sent must be the form's, in one of its languages.
  const consent = form.consent ? consents.find(text => text === parsed.consent?.trim()) ?? null : null
  if (form.consent && !consent) issues.push({ path: 'consent', message: m.t('errors.required'), key: 'forms.errors.required' })
  const answers: Answer[] = form.fields.map((field) => {
    const value = answerOf(field, parsed[field.key], issues, m)
    const choice = typeof value === 'string' ? field.choices.find(option => option.key === value)?.label ?? null : null
    return { key: field.key, kind: field.kind, role: field.role, label: field.label, value, choice }
  })
  if (issues.length) throw validation({ key: 'forms.errors.invalid' }, m.t('errors.invalid'), issues)

  // The page it came from counts only when it has an address on the site (the id comes from the visitor).
  const pageId = parsed.pageId && await hasPublicAddress(ctx.db, parsed.pageId) ? parsed.pageId.toLowerCase() : null
  const email = answers.find(answer => answer.role === 'email' && typeof answer.value === 'string')?.value as string | undefined
  const language = parsed.language ?? null
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = inTx.db
    await keepContract(tx, form.id, versionId, data)
    const [inserted] = await tx.insert(formsSubmissions).values({
      formId: form.id,
      versionId,
      answers,
      language,
      contactId: email ? await findOrAddContact(inTx, { email, language }) : null,
      pageId,
      ipHash: visitorKey(ctx, 'forms.submissions', meta.ip),
      // What the visitor ticked, and when; only a form that asks for consent keeps it.
      consent: consent ? { text: consent, at: new Date().toISOString() } : null
    }).returning()
    await recordAudit(tx, ctx, { action: 'forms.submit', targetType: 'form', targetId: form.id, summary: `Received a submission of "${form.title}"` })
    await emit(inTx, 'submission.received', { type: 'submission', id: inserted!.id }, {
      id: inserted!.id,
      form: { id: form.id, key: data.key ?? '', version: versionId },
      language,
      answers: answers.map(({ key, kind, role, value }) => ({ key, kind, role, value })),
      consent: inserted!.consent ?? null
    })
    // The team's chats hear that it came in, with a link to it, never the answers (SHADE decision 0013).
    await tellChannels(inTx, form, inserted!.createdAt)
    return inserted!
  })

  // Not awaited: a slow or unreachable mail server never holds up the visitor (the email queue tries a failed send again).
  if (notify.length) {
    void sendNotification(ctx, form, row.answers, notify).then(async () => {
      await ctx.db.update(formsSubmissions).set({ notifiedAt: new Date() }).where(eq(formsSubmissions.id, row.id))
    }).catch((error: unknown) => {
      ctx.log.error(`the submission ${row.id} could not be emailed: ${error instanceof Error ? error.name : 'unknown'}`)
    })
  }
  // The sender's own confirmation (batch FO1), when the form asks for it; never holds up the visitor either.
  if (data.confirm) {
    void sendConfirmation(ctx, form, row).catch((error: unknown) => {
      ctx.log.error(`the confirmation of the submission ${row.id} could not be sent: ${error instanceof Error ? error.name : 'unknown'}`)
    })
  }
  return { ok: true }
}
