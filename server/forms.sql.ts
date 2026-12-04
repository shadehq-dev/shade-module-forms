import { index, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { contactReference } from '@shadestack/module-sdk/server'
import type { GivenConsent } from '@shadestack/module-sdk/shared'
import type { Answer } from '../shared/schema.ts'

/**
 * What visitors sent through a form. The answers keep their key, kind, purpose and label, so a submission still
 * reads right after the form changed or was deleted. No foreign key to the form: deleting a form keeps its
 * submissions until retention or an editor removes them.
 */
export const formsSubmissions = pgTable('forms_submissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  formId: uuid('form_id').notNull(),
  /** The published version it was sent to, whose contract its answers follow. */
  versionId: uuid('version_id').notNull(),
  answers: jsonb('answers').$type<Answer[]>().notNull(),
  /** The page's language. */
  language: text('language'),
  /** The person, through the field with purpose `email` (SHADE decision 0002 point 24): unconfirmed until they prove it. */
  contactId: contactReference('contact_id'),
  /** The page the form was on, if it is published on the site. */
  pageId: uuid('page_id'),
  /** Keyed hash of the visitor's IP (never the IP itself). */
  ipHash: text('ip_hash'),
  /** The consent the visitor gave (the checkbox's text and when), if asked. */
  consent: jsonb('consent').$type<GivenConsent>(),
  /** When it was marked read (opened in the admin, or by the AI's triage); null while it is new. */
  readAt: timestamp('read_at', { withTimezone: true }),
  /** When the notification email went to the email queue; null when the form notifies no one, or it could not go. */
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
  /** When the sender's confirmation email went (batch FO1), counted for its limit per visitor and per address. */
  confirmationSentAt: timestamp('confirmation_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  index('forms_submissions_form_created_idx').on(t.formId, t.createdAt),
  index('forms_submissions_contact_idx').on(t.contactId),
  index('forms_submissions_ip_created_idx').on(t.ipHash, t.createdAt)
])

/**
 * A form's contract per published version (shade-workspace: plans/forms-next-2026-11-17.md): the JSON Schema of the
 * answers, and each field's key and kind, which publishing compares a new version with. Written when a version is
 * published (or when it is first sent to, if that came first); kept while the form is.
 */
export const formsContracts = pgTable('forms_contracts', {
  formId: uuid('form_id').notNull(),
  versionId: uuid('version_id').notNull(),
  /** The form's key in that version (its own `key` field, which subscribers filter on). */
  key: text('key').notNull(),
  schema: jsonb('schema').$type<Record<string, unknown>>().notNull(),
  fields: jsonb('fields').$type<{ key: string, kind: string, choices: string[] }[]>().notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow()
}, t => [
  primaryKey({ columns: [t.formId, t.versionId] }),
  index('forms_contracts_form_published_idx').on(t.formId, t.publishedAt)
])

/**
 * The proof-of-work challenges already answered (batch FO7, ALTCHA): each challenge's salt once, so a solved challenge
 * is never sent twice. Kept only until the challenge would have run out anyway.
 */
export const formsChallenges = pgTable('forms_challenges', {
  salt: text('salt').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
}, t => [index('forms_challenges_expires_idx').on(t.expiresAt)])
