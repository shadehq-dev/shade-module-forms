import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { actAsPlugin, assertCan, defineMcpTool, getPluginSettings, inTransaction, listEntries, notFound, recordAudit, type PluginMcpTool, type PluginMcpToolSpec, type ServiceContext } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import '../shared/actions.ts'
import type { Answer } from '../shared/schema.ts'
import type { FormsSettingValues } from '../shared/settings.ts'
import { formsSubmissions } from './forms.sql.ts'
import { FORMS } from './submit.ts'

/*
 * The AI's tools for the forms inbox (E3b; Dimitri, 18 November 2026): read and triage only. Forms are built in the
 * admin. They are gated by `forms.ai.read` and, for marking read, `forms.ai.triage` (both granted to `ai`; the inbox's
 * `forms.submissions.read` shows what visitors sent, and the AI never holds it). By default a tool shows a submission's form, when it was sent, whether it was read
 * and which fields were filled in (keys and kinds), never the answers: what visitors send is their personal data.
 * Only while an admin has switched on the plugin's setting `aiAnswers` do the read tools give the answers too, each
 * such read in the audit log (`forms.ai.answers`); the setting is read at every call, so switching it off counts at once.
 */

const READ = 'forms.ai.read'
const TRIAGE = 'forms.ai.triage'

/** A tool, safe for the AI, read-only and gated by the read action (core checks it at load and before each call). */
function tool<I extends z.ZodObject>(spec: Omit<PluginMcpToolSpec<I>, 'action' | 'readOnly'>): PluginMcpTool {
  return defineMcpTool({ ...spec, action: READ, readOnly: true })
}

/** Whether the AI may read answers now: the admin's opt-in, read at each call. */
const answersAllowed = async (ctx: ServiceContext) => (await getPluginSettings<FormsSettingValues>(ctx, 'forms')).aiAnswers

type Row = typeof formsSubmissions.$inferSelect

/** A submission as the AI sees it: what was filled in, and the answers only when the admin allowed them. */
function triaged(row: Row, withAnswers: boolean) {
  return {
    id: row.id,
    formId: row.formId,
    sentAt: row.createdAt.toISOString(),
    read: row.readAt !== null,
    language: row.language,
    filled: row.answers.filter(answer => answer.value !== null && answer.value !== '' && answer.value !== false).map(answer => ({ key: answer.key, kind: answer.kind })),
    ...(withAnswers ? { answers: row.answers.map(({ key, kind, label, value, choice }: Answer) => ({ key, kind, label, value: choice ?? value })) } : {})
  }
}

/** Audits a read that gave the AI visitors' answers: which submissions, of which forms. */
async function auditAnswers(ctx: ServiceContext, rows: readonly Row[]): Promise<void> {
  if (!rows.length) return
  await inTransaction(ctx, inTx => recordAudit(inTx.db, ctx, {
    action: 'forms.ai.answers',
    targetType: 'form-submission',
    targetId: rows.length === 1 ? rows[0]!.id : rows[0]!.formId,
    summary: `An AI tool read the answers of ${rows.length} form submission(s)`,
    meta: { submissions: rows.map(row => row.id) }
  }))
}

const FormId = z.uuid().describe('A form\'s id (from forms_list)')
const SubmissionId = z.uuid().describe('A submission\'s id (from forms_submissions)')

export const formsTools: PluginMcpTool[] = [
  tool({
    name: 'forms_list',
    description: 'The forms, with how many submissions each has and how many are not read yet. Use it to see what came in. Forms are built in the admin, not here.',
    input: z.object({}),
    handler: async (ctx) => {
      assertCan(ctx.actor, READ)
      // The forms' names, read as the plugin: the AI holds no action on the forms themselves.
      const forms = (await listEntries(actAsPlugin(ctx), FORMS, { perPage: 100, status: 'any' })).items
      const counts = await ctx.db.select({ formId: formsSubmissions.formId, total: count(), unread: sql<number>`count(*) filter (where ${formsSubmissions.readAt} is null)`.mapWith(Number) })
        .from(formsSubmissions).groupBy(formsSubmissions.formId)
      const byForm = new Map(counts.map(row => [row.formId, row]))
      return {
        answersAllowed: await answersAllowed(ctx),
        forms: forms.map(form => ({ id: form.id, title: String((form.data as { title?: string }).title ?? ''), total: byForm.get(form.id)?.total ?? 0, unread: byForm.get(form.id)?.unread ?? 0 }))
      }
    }
  }),
  tool({
    name: 'forms_submissions',
    description: 'A form\'s submissions, newest first (at most 50): when each was sent, whether it was read, and which fields were filled in. The answers themselves only when the business allowed AI tools to read them (answersAllowed in forms_list); otherwise never.',
    input: z.object({ form: FormId, unreadOnly: z.boolean().optional().describe('Only those not read yet'), page: z.number().int().min(1).optional() }),
    handler: async (ctx, input) => {
      assertCan(ctx.actor, READ)
      const where = input.unreadOnly ? and(eq(formsSubmissions.formId, input.form), isNull(formsSubmissions.readAt)) : eq(formsSubmissions.formId, input.form)
      const rows = await ctx.db.select().from(formsSubmissions).where(where).orderBy(desc(formsSubmissions.createdAt), desc(formsSubmissions.id)).limit(50).offset(((input.page ?? 1) - 1) * 50)
      const withAnswers = await answersAllowed(ctx)
      if (withAnswers) await auditAnswers(ctx, rows)
      return { answersAllowed: withAnswers, submissions: rows.map(row => triaged(row, withAnswers)) }
    }
  }),
  tool({
    name: 'forms_submission',
    description: 'One submission: when it was sent, whether it was read, and which fields were filled in. Its answers only when the business allowed AI tools to read them; otherwise never.',
    input: z.object({ submission: SubmissionId }),
    handler: async (ctx, input) => {
      assertCan(ctx.actor, READ)
      const [row] = await ctx.db.select().from(formsSubmissions).where(eq(formsSubmissions.id, input.submission))
      if (!row) throw notFound({ key: 'forms.errors.submissionNotFound' }, 'Submission not found')
      const withAnswers = await answersAllowed(ctx)
      if (withAnswers) await auditAnswers(ctx, [row])
      return { answersAllowed: withAnswers, submission: triaged(row, withAnswers) }
    }
  }),
  defineMcpTool({
    name: 'forms_mark_read',
    description: 'Marks submissions read (handled) or not read, as the inbox does. Nothing else changes; nothing is sent.',
    action: TRIAGE,
    readOnly: false,
    input: z.object({ submissions: z.array(SubmissionId).min(1).max(50), read: z.boolean().default(true) }),
    handler: async (ctx, input) => {
      assertCan(ctx.actor, TRIAGE)
      const marked = await ctx.db.update(formsSubmissions).set({ readAt: input.read ? new Date() : null }).where(inArray(formsSubmissions.id, input.submissions)).returning({ id: formsSubmissions.id })
      return { marked: marked.length }
    }
  })
]
