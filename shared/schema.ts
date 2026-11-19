import * as z from 'zod'
import { ConsentText, GivenConsent, SpamCheckFields } from '@shadestack/plugin-sdk/shared'

/*
 * The forms' shapes (SHADE decision 0049 point 3; shade-workspace: plans/forms-next-2026-11-17.md, "The submission
 * contract"): the field kinds, their purposes, what a visitor sends, and what a submission is, in the admin and in the
 * event `forms.submission.received`.
 */

/** A field's kind. A choice is a `select` (a list) or a `radio` (buttons in a fieldset), each with its keyed choices. */
export const FIELD_KINDS = ['text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkbox'] as const
export const FieldKind = z.enum(FIELD_KINDS)
export type FieldKind = z.infer<typeof FieldKind>

/** The kinds' names in the form editor (English; Dutch in `admin/locales/labels.nl.json`). */
export const KIND_LABELS: Record<FieldKind, string> = {
  text: 'Short text',
  textarea: 'Long text',
  email: 'Email address',
  phone: 'Phone number',
  number: 'Number',
  date: 'Date',
  select: 'Choice from a list',
  radio: 'Choice of buttons',
  checkbox: 'Checkbox'
}

/**
 * A field's purpose: HTML's `autocomplete` names (WCAG 1.3.5), so a browser fills it in and another plugin asks for
 * "the email" without knowing the field's key. The one with `email` links the submission to a contact.
 */
export const FIELD_ROLES = ['email', 'name', 'given-name', 'family-name', 'tel', 'organization', 'street-address', 'postal-code', 'address-level2', 'country-name'] as const
export const FieldRole = z.enum(FIELD_ROLES)
export type FieldRole = z.infer<typeof FieldRole>

/** The purposes' names in the form editor. */
export const ROLE_LABELS: Record<FieldRole, string> = {
  'email': 'Email address',
  'name': 'Full name',
  'given-name': 'First name',
  'family-name': 'Last name',
  'tel': 'Phone number',
  'organization': 'Organisation',
  'street-address': 'Street and number',
  'postal-code': 'Postcode',
  'address-level2': 'Town or city',
  'country-name': 'Country'
}

/** A field or choice key: lowercase letters, digits and dashes, as the slug field writes them. */
export const FieldKey = z.string().min(1).max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)

/** A form entry's data, as stored (one language's). */
export interface FormData {
  title?: string
  key?: string
  fields?: { label?: string, kind?: string, required?: boolean, choices?: { label?: string, key?: string }[] | null, help?: string | null, key?: string, role?: string | null }[]
  submitLabel?: string
  successMessage?: string
  consent?: string | null
  notify?: string | null
  /** Whether the sender gets a confirmation email (batch FO1). */
  confirm?: boolean | null
}

/** One field of a published form, as the site renders it. */
export interface PublishedFormField {
  key: string
  label: string
  kind: FieldKind
  role: FieldRole | null
  required: boolean
  choices: { key: string, label: string }[]
  help: string
}

/** A published form, as the site renders it (without where submissions are emailed). */
export interface PublishedForm {
  id: string
  title: string
  fields: PublishedFormField[]
  submitLabel: string
  successMessage: string
  /** The consent checkbox's text; null: no checkbox. Visitors must tick it. */
  consent: string | null
}

/** A form's data as the site shows it: its fields by key, kinds and purposes checked. */
export function toPublishedForm(id: string, data: FormData): PublishedForm {
  return {
    id,
    title: data.title ?? '',
    fields: (data.fields ?? []).map((field): PublishedFormField => ({
      key: field.key ?? '',
      label: field.label ?? '',
      kind: FieldKind.safeParse(field.kind).data ?? 'text',
      role: FieldRole.safeParse(field.role).data ?? null,
      required: !!field.required,
      choices: (field.choices ?? []).map(choice => ({ key: choice.key ?? '', label: choice.label ?? '' })),
      help: field.help ?? ''
    })),
    submitLabel: data.submitLabel ?? '',
    successMessage: data.successMessage ?? '',
    consent: data.consent?.trim() || null
  }
}

/** Keys a field may not take: what a form sends beside its fields (`elapsedMs` and `pageId` are no keys' shape). */
export const RESERVED_KEYS: ReadonlySet<string> = new Set(['form', 'website', 'consent', 'language', 'altcha'])

/**
 * What a form on a page posts (the island's `callRoute` with the form: its controls by name, beside these). Untrusted:
 * from anonymous visitors. The fields' values are checked against the form by key; other names are ignored.
 */
export const SubmitInput = z.object({
  /** The form's id. */
  form: z.uuid(),
  pageId: z.uuid().optional(),
  /** The spam check's honeypot (`website`) and fill time (`elapsedMs`): filled-in or very fast submissions are dropped quietly. */
  ...SpamCheckFields,
  /** The consent checkbox's text, when the visitor ticked it (kept with the submission). */
  consent: ConsentText.optional(),
  /** The answer to the form's proof-of-work challenge (batch FO7, ALTCHA: base64 JSON); without a good one it is dropped quietly. */
  altcha: z.string().max(2000).optional(),
  /** The page's language, for the visitor's messages and the contact. */
  language: z.string().trim().min(2).max(35).regex(/^[a-zA-Z]{2,3}([-_][a-zA-Z0-9]{2,8})*$/).optional()
}).catchall(z.union([z.string().max(10_000), z.boolean()]))
export type SubmitInput = z.input<typeof SubmitInput>

/**
 * One answer, in the form's order: the field's key, kind and purpose, and its value in one shape per kind: text a
 * string, number a number, date an ISO date, a choice the choice's key, a checkbox a boolean; null when left empty.
 */
export const Answer = z.object({
  key: FieldKey,
  kind: FieldKind,
  role: FieldRole.nullable(),
  /** The field's label when it was sent, for people reading it (the admin, the email, the CSV). */
  label: z.string(),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  /** A choice's label when it was sent, for people reading it; null for other kinds. */
  choice: z.string().nullable()
})
export type Answer = z.infer<typeof Answer>

/**
 * The event `forms.submission.received` (SHADE decision 0053 point 2): one event for every form, with the form's key
 * and version, so a subscriber filters on `form.key` and checks the answers against that version's contract (its
 * JSON Schema, `GET /contracts/:version`). Answers without their labels: a subscriber reads them by key and purpose.
 */
export const SubmissionReceived = z.object({
  id: z.uuid(),
  form: z.object({ id: z.uuid(), key: z.string(), version: z.uuid() }),
  language: z.string().nullable(),
  answers: z.array(Answer.omit({ label: true, choice: true })),
  consent: GivenConsent.nullable()
})
export type SubmissionReceived = z.infer<typeof SubmissionReceived>

/** A submission in the admin's inbox. */
export const Submission = z.object({
  id: z.uuid(),
  formId: z.uuid(),
  answers: z.array(Answer),
  pageId: z.uuid().nullable(),
  /** The title of the page it was sent from, when that page still has an address. */
  pageTitle: z.string().nullable(),
  /** The consent the visitor gave with it, if the form asked. */
  consent: GivenConsent.nullable(),
  /** Marked read: opened in the admin, or by the AI's triage. */
  read: z.boolean(),
  /** When it was marked read; null while it is new. */
  readAt: z.string().nullable(),
  /** When the notification email went to the email queue; null when no one was notified. */
  notifiedAt: z.string().nullable(),
  createdAt: z.string()
})
export type Submission = z.infer<typeof Submission>

export const SubmissionQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25),
  /** Only submissions not opened yet. */
  unreadOnly: z.stringbool().optional()
})

/** A form in the inbox's selector: existing forms, and deleted ones that still have submissions. */
export interface SubmissionForm {
  id: string
  /** Null for a deleted form. */
  title: string | null
  deleted: boolean
  total: number
  unread: number
}

/**
 * A published form as any frontend draws it (`GET /published/:key`): its fields by key with their purpose, the button,
 * the message after sending and the consent text, in the language asked for. Never where submissions are emailed.
 */
export const PublishedFormAnswer = z.object({
  id: z.uuid(),
  key: z.string(),
  title: z.string(),
  fields: z.array(z.object({
    key: z.string(),
    label: z.string(),
    kind: FieldKind,
    role: FieldRole.nullable(),
    required: z.boolean(),
    help: z.string(),
    choices: z.array(z.object({ key: z.string(), label: z.string() }))
  })),
  submitLabel: z.string(),
  successMessage: z.string(),
  consent: z.string().nullable()
})
export type PublishedFormAnswer = z.infer<typeof PublishedFormAnswer>

/** Marks a submission read or unread. */
export const MarkInput = z.object({ read: z.boolean() })

/** What `GET /challenge` answers (batch FO7): an ALTCHA challenge, signed by this instance. */
export const ChallengeAnswer = z.object({
  algorithm: z.string(),
  challenge: z.string(),
  maxnumber: z.number().int().optional(),
  salt: z.string(),
  signature: z.string()
})
