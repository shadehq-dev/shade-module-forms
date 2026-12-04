import { inArray, lt } from 'drizzle-orm'
import { contactEmail, defineModule } from '@shadestack/module-sdk/server'
import { FORMS_ACTIONS } from './shared/actions.ts'
import { forms } from './shared/collections.ts'
import { SETTINGS_FIELDS } from './shared/settings.ts'
import { SubmissionReceived, type FormData } from './shared/schema.ts'
import { collectionTables } from './server/collections.generated.sql.ts'
import { checkFormPublish, checkFormSave, keepContract } from './server/contract.ts'
import { formsChallenges, formsContracts, formsSubmissions } from './server/forms.sql.ts'
import { SUBMISSION } from './server/notify.ts'
import { CONFIRMATION, LINK_PURPOSES } from './server/confirmation.ts'
import { routes } from './server/routes.ts'
import { formsSource } from './server/sources.ts'
import { formsTools } from './server/mcp.ts'
import { STARTERS } from './server/starters.ts'
import { FORMS } from './server/submit.ts'

export * from './shared/schema.ts'
export { forms } from './shared/collections.ts'

/**
 * Forms: editors build forms, a page shows one, and what visitors send is kept in an inbox in the admin and emailed to
 * the form's addresses (SHADE decision 0002 point 3: forms are a module, no longer part of core). Every submission is
 * the event `forms.submission.received`, with its answers by field key and purpose, for any module that acts on it.
 */
export default defineModule({
  name: 'forms',
  version: '0.1.0',
  shade: '^0.1.0-next.0',
  description: 'Forms editors build, sent from the site, kept in an inbox in the admin.',
  // What the module's own actor reads (decision 0011): its forms, to check what visitors send and show them on pages.
  uses: [`collections.${FORMS}.read`],

  // What it may do (SHADE decision 0011): its public route (the site's forms) and admin routes, notifications by email,
  // the submissions' personal data, its dashboard widget, and hearing its forms published (subscribe). Its submissions
  // refer to contacts, which the consent screen lists under accounts; optional, as visitors send forms without an account.
  capabilities: { http: {}, email: {}, personalData: {}, accounts: { need: 'optional' }, adminPlaces: {}, subscribe: {}, channels: { kinds: { submission: 'A form was sent: which form, when, and a link to it in the inbox (never the answers)' } } },

  // One event for every form (SHADE decision 0012 point 24): a subscriber filters on `form.key`. Not sent out as a
  // webhook yet: which forms' answers may leave is chosen per form, after 0.1.0.
  emits: {
    'submission.received': { description: 'A visitor sent a form: its answers by field key and purpose', data: SubmissionReceived, personal: true }
  },

  // Whether the AI's tools may read what visitors sent: off by default (Dimitri, 18 November 2026).
  settings: { fields: SETTINGS_FIELDS },

  collections: [forms],
  saveChecks: { [FORMS]: checkFormSave },
  publishChecks: { [FORMS]: checkFormPublish },
  dataSources: [formsSource],

  db: {
    tables: { formsSubmissions, formsContracts, formsChallenges },
    // Its form collection's tables (`pnpm collections`), in its own migrations too.
    collectionTables,
    migrationsFolder: 'migrations'
  },

  // The email to a form's addresses and the sender's confirmation (batch FO1), which admins may edit on SHADE's
  // Messages screen (decision 0013 point 25).
  emailTemplates: { submission: SUBMISSION, confirmation: CONFIRMATION },
  // The sender's confirm-your-address link in that confirmation: SHADE's signed links (decision 0002 point 21.8).
  links: { purposes: LINK_PURPOSES },

  server: { routes },

  // A version's contract is kept when it goes live, so what was published is what publishing compares with next.
  on: {
    'entries.entry.published': async (ctx, event) => {
      if (event.data.collection !== FORMS || !event.data.versionId || !event.data.entry) return
      await keepContract(ctx.db, event.subject.id, event.data.versionId, event.data.entry.data as FormData)
    }
  },

  // The Form starter it gives the website editor (SHADE decision 0012 point 26): picked per form, only while the website
  // module is installed and on; a site on another frontend posts to the same route.
  contributes: { website: { starters: STARTERS } },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/modules/forms/submissions', name: 'forms-submissions', file: 'admin/SubmissionsPage.vue' }
    ],
    sidebar: [
      { label: 'forms.sidebar', icon: 'i-lucide-inbox', to: '/modules/forms/submissions', requires: 'forms.submissions.read', badge: '/unread-count', section: 'content' }
    ],
    // What waits: the submissions nobody opened yet, in SHADE's Inbox.
    inbox: [
      { id: 'submissions', label: 'forms.sidebar', icon: 'i-lucide-inbox', requires: 'forms.submissions.read', count: '/unread-count', items: '/inbox', to: '/modules/forms/submissions' }
    ],
    widgets: [
      { id: 'unread', label: 'forms.widgets.unread', description: 'forms.widgets.unreadDescription', file: 'admin/UnreadWidget.vue', requires: 'forms.submissions.read', size: 'small', sizes: ['small'] }
    ]
  },

  // Tools for an AI assistant (E3b): read and triage only, the answers only while an admin allows them (`aiAnswers`).
  mcp: { tools: formsTools },

  // The inbox's actions: editors read and delete what visitors sent, as they did in core; the AI never holds them, only
  // its triage action, which shows no answers unless the setting allows them.
  permissions: {
    actions: FORMS_ACTIONS,
    grants: { editor: ['forms.submissions.read', 'forms.submissions.delete'], ai: ['forms.ai.read', 'forms.ai.triage'] }
  },

  // A year by default, 30 days at least (decision 0017).
  retention: [
    {
      key: 'submissions',
      label: 'forms.retention.submissions',
      defaultDays: 365,
      minDays: 30,
      purge: async (db, before) => (await db.delete(formsSubmissions).where(lt(formsSubmissions.createdAt, before)).returning({ id: formsSubmissions.id })).length
    }
  ],

  // What a person can ask to see or have deleted (decision 0017), by their contacts (SHADE decision 0002 point 24): the
  // submissions linked to them through the field with purpose `email`.
  personalData: [
    {
      key: 'submissions',
      label: 'forms.privacy.submissions',
      tables: [formsSubmissions],
      find: async (ctx, _email, _accountIds, contactIds) => contactIds.length
        ? (await ctx.db.select({ row: formsSubmissions, email: contactEmail(formsSubmissions.contactId) }).from(formsSubmissions).where(inArray(formsSubmissions.contactId, [...contactIds])))
            .map(({ row, email }) => ({
              form: row.formId,
              email,
              answers: row.answers.map(answer => ({ label: answer.label, value: answer.value })),
              language: row.language,
              page: row.pageId,
              consent: row.consent,
              createdAt: row.createdAt.toISOString(),
              ipHash: row.ipHash
            }))
        : [],
      erase: async (ctx, _email, _accountIds, contactIds) => contactIds.length
        ? (await ctx.db.delete(formsSubmissions).where(inArray(formsSubmissions.contactId, [...contactIds])).returning({ id: formsSubmissions.id })).length
        : 0
    }
  ]
})
