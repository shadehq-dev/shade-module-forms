import * as z from 'zod'
import { parseInput, SPAM_CHECK_RATE_LIMIT, type ModuleRoute } from '@shadestack/module-sdk/server'
import { ChallengeAnswer, MarkInput, PublishedFormAnswer, SubmissionQuery, SubmitInput } from '../shared/schema.ts'
import { newChallenge } from './altcha.ts'
import { countUnread, deleteSubmission, deleteSubmissions, exportSubmissions, listSubmissionForms, listSubmissions, markSubmission, unreadInbox } from './inbox.ts'
import { publishedFormByKey } from './sources.ts'
import { submitForm } from './submit.ts'

/**
 * Thin: parse, call the service, return. The public routes are served at /api/v1/account/forms/* (the site's forms: one
 * by its key, a proof-of-work challenge, and sending one),
 * the rest at /api/packages/forms/* (the admin's inbox). The CSV is a bulk export of visitors' answers: `personal`, so
 * only a signed-in team member takes it, never a token (SHADE decision 0010 point 14).
 */
export const routes: ModuleRoute[] = [
  {
    method: 'POST',
    path: '/submit',
    auth: 'public',
    rateLimit: SPAM_CHECK_RATE_LIMIT,
    doc: { summary: 'Sends a form: its answers by field key', body: SubmitInput },
    answer: z.object({ ok: z.literal(true) }),
    handler: (ctx, request) => submitForm(ctx, parseInput(SubmitInput, request.body), { ip: request.ip })
  },
  {
    // A proof-of-work challenge (batch FO7, ALTCHA) the page answers before it sends a form: never cached, one each time.
    method: 'GET',
    path: '/challenge',
    auth: 'public',
    rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' },
    doc: { summary: 'A proof-of-work challenge (ALTCHA) to answer before sending a form' },
    answer: ChallengeAnswer,
    handler: ctx => newChallenge(ctx)
  },
  {
    // A published form by key, for a frontend that draws it itself (the lead site starter): public content, cached a
    // minute; `language` picks the translation.
    method: 'GET',
    path: '/published/:key',
    auth: 'public',
    rateLimit: { limit: 300, windowMs: 60_000, key: 'ip' },
    cache: { maxAgeSeconds: 60 },
    doc: { summary: 'A published form by its key, with its fields, as a frontend draws it', query: z.object({ language: z.string().optional() }) },
    answer: PublishedFormAnswer,
    handler: (ctx, request) => publishedFormByKey(ctx, request.params.key ?? '', typeof request.query.language === 'string' && /^[a-zA-Z]{2,3}([-_][a-zA-Z0-9]{2,8})*$/.test(request.query.language) ? request.query.language : undefined)
  },
  {
    method: 'GET',
    path: '/forms',
    doc: { summary: 'The forms with their number of submissions and of new ones, and deleted forms that still have submissions' },
    handler: ctx => listSubmissionForms(ctx)
  },
  {
    method: 'GET',
    path: '/unread-count',
    doc: { summary: 'Submissions not opened yet, over every form' },
    handler: ctx => countUnread(ctx)
  },
  {
    // SHADE's Inbox lists these beside what else waits (the manifest's `admin.inbox`).
    method: 'GET',
    path: '/inbox',
    doc: { summary: 'The newest submissions not opened yet, as SHADE\'s Inbox lists them' },
    handler: ctx => unreadInbox(ctx)
  },
  {
    method: 'GET',
    path: '/forms/:id/submissions',
    doc: { summary: 'A form\'s submissions, newest first', query: SubmissionQuery },
    handler: (ctx, request) => listSubmissions(ctx, request.params.id ?? '', request.query)
  },
  {
    method: 'GET',
    path: '/forms/:id/submissions.csv',
    personal: true,
    doc: { summary: 'A form\'s submissions as CSV (a signed-in session only)' },
    handler: async (ctx, request) => new Response(await exportSubmissions(ctx, request.params.id ?? ''), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="submissions-${(request.params.id ?? '').slice(0, 8)}.csv"`
      }
    })
  },
  {
    method: 'PUT',
    path: '/forms/:id/submissions/:submission/read',
    doc: { summary: 'Marks a submission read or unread', body: MarkInput },
    handler: (ctx, request) => markSubmission(ctx, request.params.id ?? '', request.params.submission ?? '', parseInput(MarkInput, request.body))
  },
  {
    method: 'DELETE',
    path: '/forms/:id/submissions/:submission',
    doc: { summary: 'Deletes one submission' },
    handler: async (ctx, request) => {
      await deleteSubmission(ctx, request.params.id ?? '', request.params.submission ?? '')
      return { ok: true }
    }
  },
  {
    method: 'DELETE',
    path: '/forms/:id/submissions',
    doc: { summary: 'Deletes every submission of a form' },
    handler: (ctx, request) => deleteSubmissions(ctx, request.params.id ?? '')
  }
]
