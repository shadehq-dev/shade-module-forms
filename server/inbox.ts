import { and, asc, count, desc, eq, gt, isNull, or, sql } from 'drizzle-orm'
import {
  actAsModule,
  assertCan,
  csvCell,
  inTransaction,
  languagesOf,
  listEntries,
  notFound,
  parseInput,
  publicAddresses,
  readSiteSettings,
  recordAudit,
  type DbOrTx,
  type Entry,
  type ModuleInboxItems,
  type ServiceContext
} from '@shadestack/module-sdk/server'
import * as z from 'zod'
import '../shared/actions.ts'
import { MarkInput, SubmissionQuery, type Answer, type Submission, type SubmissionForm } from '../shared/schema.ts'
import { formsSubmissions } from './forms.sql.ts'
import { FORMS } from './submit.ts'

/*
 * The inbox (SHADE decision 0002 point 3, moved from core with the forms): each form's submissions, newest first, read
 * and unread, deleted one at a time or all at once, and taken as CSV (the module's actions `forms.submissions.read` and
 * `.delete`; the forms themselves are listed with the collection's own read action, which editors have).
 */

const READ = 'forms.submissions.read'
const DELETE = 'forms.submissions.delete'

type Row = typeof formsSubmissions.$inferSelect

const uuid = z.uuid()
/** An id from the address, or NOT_FOUND. */
function idOf(value: string, what: 'form' | 'submission'): string {
  const parsed = uuid.safeParse(value)
  if (!parsed.success) throw notFound({ key: what === 'form' ? 'forms.errors.notFound' : 'forms.errors.submissionNotFound' }, what === 'form' ? 'Form not found' : 'Submission not found')
  return parsed.data.toLowerCase()
}

const toSubmission = (row: Row, pageTitles: ReadonlyMap<string, string> = new Map()): Submission => ({
  id: row.id,
  formId: row.formId,
  answers: row.answers,
  pageId: row.pageId,
  pageTitle: row.pageId ? pageTitles.get(row.pageId) ?? null : null,
  consent: row.consent ?? null,
  read: row.readAt !== null,
  readAt: row.readAt?.toISOString() ?? null,
  notifiedAt: row.notifiedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString()
})

/** Every form, drafts included, a page at a time (forms are few). */
async function allForms(ctx: ServiceContext): Promise<Entry[]> {
  const found: Entry[] = []
  for (let page = 1; ; page++) {
    const result = await listEntries(ctx, FORMS, { page, perPage: 100, status: 'any' })
    found.push(...result.items)
    if (page * 100 >= result.total) return found
  }
}

/** A form's submissions, newest first. Permission: reading forms. */
export async function listSubmissions(ctx: ServiceContext, formId: string, query: z.input<typeof SubmissionQuery>): Promise<{ items: Submission[], total: number, page: number, perPage: number }> {
  assertCan(ctx.actor, READ)
  const parsed = parseInput(SubmissionQuery, query)
  const form = idOf(formId, 'form')
  const where = parsed.unreadOnly ? and(eq(formsSubmissions.formId, form), isNull(formsSubmissions.readAt)) : eq(formsSubmissions.formId, form)
  const [rows, [total]] = await Promise.all([
    ctx.db.select().from(formsSubmissions).where(where).orderBy(desc(formsSubmissions.createdAt), desc(formsSubmissions.id)).limit(parsed.perPage).offset((parsed.page - 1) * parsed.perPage),
    ctx.db.select({ value: count() }).from(formsSubmissions).where(where)
  ])
  // "Sent from": the titles of the pages that still have an address (public, so read as the module).
  const pageIds = new Set(rows.map(row => row.pageId).filter((id): id is string => !!id))
  const titles = new Map<string, string>()
  if (pageIds.size) {
    const languages = languagesOf(await readSiteSettings(ctx.db))
    for (const address of await publicAddresses(actAsModule(ctx), languages)) {
      if (pageIds.has(address.id) && address.locale === languages.default) titles.set(address.id, address.title)
    }
  }
  return { items: rows.map(row => toSubmission(row, titles)), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/**
 * The inbox's forms: every form with its number of submissions and of new ones, and forms deleted since that still
 * have submissions (title null), so those stay reachable until retention removes them or an editor deletes them.
 * Existing forms by title, deleted ones last. Permission: reading forms.
 */
export async function listSubmissionForms(ctx: ServiceContext): Promise<SubmissionForm[]> {
  assertCan(ctx.actor, READ)
  const [forms, counts] = await Promise.all([
    allForms(ctx),
    ctx.db.select({
      formId: formsSubmissions.formId,
      total: count(),
      unread: sql<number>`count(*) filter (where ${formsSubmissions.readAt} is null)`.mapWith(Number)
    }).from(formsSubmissions).groupBy(formsSubmissions.formId)
  ])
  const byForm = new Map(counts.map(row => [row.formId, row]))
  const existing = forms
    .map(form => ({ id: form.id, title: String((form.data as { title?: string }).title ?? ''), deleted: false, total: byForm.get(form.id)?.total ?? 0, unread: byForm.get(form.id)?.unread ?? 0 }))
    .sort((a, b) => a.title.localeCompare(b.title))
  const known = new Set(forms.map(form => form.id))
  const deleted = counts.filter(row => !known.has(row.formId)).map(row => ({ id: row.formId, title: null, deleted: true, total: row.total, unread: row.unread }))
  return [...existing, ...deleted]
}

/** Marks a submission read or unread. Permission: reading forms (reading is what it records). Not audited. */
export async function markSubmission(ctx: ServiceContext, formId: string, id: string, input: z.input<typeof MarkInput>): Promise<Submission> {
  assertCan(ctx.actor, READ)
  const { read } = parseInput(MarkInput, input)
  const [row] = await ctx.db.update(formsSubmissions).set({ readAt: read ? new Date() : null }).where(and(eq(formsSubmissions.id, idOf(id, 'submission')), eq(formsSubmissions.formId, idOf(formId, 'form')))).returning()
  if (!row) throw notFound({ key: 'forms.errors.submissionNotFound' }, 'Submission not found')
  return toSubmission(row)
}

/** Submissions not opened yet, over every form: the sidebar's badge and the dashboard widget. Permission: reading forms. */
export async function countUnread(ctx: ServiceContext): Promise<{ count: number }> {
  assertCan(ctx.actor, READ)
  const [row] = await ctx.db.select({ value: count() }).from(formsSubmissions).where(isNull(formsSubmissions.readAt))
  return { count: row?.value ?? 0 }
}

/** Who sent it, as their answers say: a name, else an address; null when the form asks neither. */
function senderOf(answers: readonly Answer[]): string | null {
  const text = (role: Answer['role']) => answers.find(answer => answer.role === role && typeof answer.value === 'string' && answer.value.trim())?.value as string | undefined
  const name = text('name') ?? [text('given-name'), text('family-name')].filter(Boolean).join(' ')
  return name || text('email') || null
}

/** A line of the first written answer, cut short. */
function firstLine(answers: readonly Answer[]): string | undefined {
  const value = answers.find(answer => typeof answer.value === 'string' && answer.value.trim())?.value as string | undefined
  const line = value?.trim().split('\n')[0]
  return line && line.length > 80 ? `${line.slice(0, 80).trimEnd()}…` : line
}

/**
 * The newest 20 submissions not opened yet, for SHADE's Inbox (the `admin.inbox` source): who sent each, or its form,
 * opening the form's submissions. Permission: reading forms.
 */
export async function unreadInbox(ctx: ServiceContext): Promise<ModuleInboxItems> {
  assertCan(ctx.actor, READ)
  const [rows, forms] = await Promise.all([
    ctx.db.select().from(formsSubmissions).where(isNull(formsSubmissions.readAt)).orderBy(desc(formsSubmissions.createdAt), desc(formsSubmissions.id)).limit(20),
    allForms(ctx)
  ])
  const titles = new Map(forms.map(form => [form.id, String((form.data as { title?: string }).title ?? '')]))
  return {
    items: rows.map((row) => {
      const form = titles.get(row.formId) || ''
      const sender = senderOf(row.answers)
      const detail = sender ? form : firstLine(row.answers)
      return {
        id: row.id,
        title: sender ?? (form || row.formId),
        ...(detail ? { detail } : {}),
        at: row.createdAt.toISOString(),
        to: `/modules/forms/submissions?form=${row.formId}`
      }
    })
  }
}

/** Deletes one submission (a visitor's request). Permission: deleting forms. Audited. */
export async function deleteSubmission(ctx: ServiceContext, formId: string, id: string): Promise<void> {
  assertCan(ctx.actor, DELETE)
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(formsSubmissions).where(and(eq(formsSubmissions.id, idOf(id, 'submission')), eq(formsSubmissions.formId, idOf(formId, 'form')))).returning({ id: formsSubmissions.id })
    if (!deleted) throw notFound({ key: 'forms.errors.submissionNotFound' }, 'Submission not found')
    await recordAudit(tx, ctx, { action: 'forms.submissions.delete', targetType: 'form-submission', targetId: deleted.id, summary: 'Deleted a form submission' })
  })
}

/** Deletes every submission of a form, for example of a deleted form. Permission: deleting forms. Audited with the count. */
export async function deleteSubmissions(ctx: ServiceContext, formId: string): Promise<{ deleted: number }> {
  assertCan(ctx.actor, DELETE)
  const form = idOf(formId, 'form')
  return ctx.db.transaction(async (tx) => {
    const rows = await tx.delete(formsSubmissions).where(eq(formsSubmissions.formId, form)).returning({ id: formsSubmissions.id })
    await recordAudit(tx, ctx, { action: 'forms.submissions.delete', targetType: 'form', targetId: form, summary: `Deleted all ${rows.length} submission(s) of a form`, meta: { count: rows.length } })
    return { deleted: rows.length }
  })
}

/** How many submissions are read at a time for a CSV. */
const PAGE = 500

/** Every submission of a form, oldest first, a page at a time (keyset on the time sent and the id). */
async function* submissionRows(db: DbOrTx, formId: string): AsyncGenerator<Row> {
  let after: { createdAt: Date, id: string } | null = null
  for (;;) {
    const cursor: { createdAt: Date, id: string } | null = after
    const rows: Row[] = await db.select().from(formsSubmissions)
      .where(and(eq(formsSubmissions.formId, formId), cursor ? or(gt(formsSubmissions.createdAt, cursor.createdAt), and(eq(formsSubmissions.createdAt, cursor.createdAt), gt(formsSubmissions.id, cursor.id))) : undefined))
      .orderBy(asc(formsSubmissions.createdAt), asc(formsSubmissions.id))
      .limit(PAGE)
    yield* rows
    if (rows.length < PAGE) return
    const last = rows.at(-1)!
    after = { createdAt: last.createdAt, id: last.id }
  }
}

/** The byte order mark that tells a spreadsheet the CSV is UTF-8. */
const BOM = String.fromCharCode(0xFEFF)

/**
 * Every submission of a form as CSV (UTF-8 with BOM, formula-safe through `csvCell`), oldest first: choices by their
 * key and checkboxes as yes and no, for working with the data. A column per field key that ever appeared, headed by its
 * latest label, so renaming or reordering keeps the columns. Permission: reading forms; a session only (the route is
 * `personal`): a bulk export of visitors' answers never goes to a token. Audited (`forms.submissions.export`).
 */
export async function exportSubmissions(ctx: ServiceContext, formId: string): Promise<string> {
  assertCan(ctx.actor, READ)
  const form = idOf(formId, 'form')
  const columns = new Map<string, string>()
  let rows = 0
  for await (const row of submissionRows(ctx.db, form)) {
    rows++
    for (const answer of row.answers) columns.set(answer.key, answer.label)
  }
  let csv = `${BOM}${['Sent', ...columns.values()].map(csvCell).join(',')}\r\n`
  for await (const row of submissionRows(ctx.db, form)) {
    const byKey = new Map(row.answers.map(answer => [answer.key, answer]))
    csv += `${[row.createdAt.toISOString(), ...[...columns.keys()].map((key) => {
      const answer = byKey.get(key)
      return !answer || answer.value === null ? '' : typeof answer.value === 'boolean' ? (answer.value ? 'yes' : 'no') : String(answer.value)
    })].map(csvCell).join(',')}\r\n`
  }
  await inTransaction(ctx, inTx => recordAudit(inTx.db, ctx, { action: 'forms.submissions.export', targetType: 'form', targetId: form, summary: `Exported ${rows} submission(s) of a form as CSV`, meta: { count: rows } }))
  return csv
}
