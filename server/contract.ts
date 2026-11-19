import { desc, eq } from 'drizzle-orm'
import * as z from 'zod'
import { isBoundNameAllowed } from '@shadestack/plugin-website/sdk'
import type { DbOrTx, PublishCheck, SaveCheck } from '@shadestack/plugin-sdk/server'
import { RESERVED_KEYS, toPublishedForm, type FormData, type PublishedForm, type PublishedFormField } from '../shared/schema.ts'
import { formsContracts } from './forms.sql.ts'

/*
 * The submission contract (shade-workspace: plans/forms-next-2026-11-17.md): every field and choice has a key, every
 * answer one value shape per kind, and each published version a JSON Schema of its answers (from Zod's own
 * `toJSONSchema`), stored with the version, so a subscriber can check what it receives. Publishing refuses a version
 * whose form key changed or whose field keeps a key under another kind: a consumer of the key would get another shape.
 */

/** The value one field's answer has, by kind; null when left empty (never for a required field). */
function valueSchema(field: PublishedFormField): z.ZodType {
  const value = {
    text: z.string().max(500),
    textarea: z.string().max(10_000),
    email: z.email(),
    phone: z.string().max(30),
    number: z.number(),
    date: z.iso.date(),
    select: z.enum(field.choices.length ? field.choices.map(choice => choice.key) as [string, ...string[]] : ['']),
    radio: z.enum(field.choices.length ? field.choices.map(choice => choice.key) as [string, ...string[]] : ['']),
    checkbox: z.boolean()
  }[field.kind]
  return field.required ? value : value.nullable()
}

/** The answers of a form as a schema: an array of `{ key, kind, role, value }`, one shape per field, by key. */
export function answersSchema(form: PublishedForm): z.ZodType {
  const one = form.fields.map(field => z.object({
    key: z.literal(field.key),
    kind: z.literal(field.kind),
    role: field.role ? z.literal(field.role) : z.null(),
    value: valueSchema(field)
  }))
  const [first, ...rest] = one
  return z.array(first ? rest.reduce<z.ZodType>((all, next) => all.or(next), first) : z.never()).max(form.fields.length)
}

/** A published version's contract row: its JSON Schema and each field's key, kind and choice keys. */
export function contractOf(form: PublishedForm, key: string): Pick<typeof formsContracts.$inferInsert, 'key' | 'schema' | 'fields'> {
  return {
    key,
    schema: z.toJSONSchema(answersSchema(form), { io: 'output', unrepresentable: 'throw' }) as Record<string, unknown>,
    fields: form.fields.map(field => ({ key: field.key, kind: field.kind, choices: field.choices.map(choice => choice.key) }))
  }
}

/** Stores a published version's contract, once (a version's contract never changes). */
export async function keepContract(db: DbOrTx, formId: string, versionId: string, data: FormData): Promise<void> {
  const form = toPublishedForm(formId, data)
  await db.insert(formsContracts).values({ formId, versionId, ...contractOf(form, data.key ?? '') }).onConflictDoNothing()
}

/** The contract of the version last published, if any. */
export async function latestContract(db: DbOrTx, formId: string): Promise<typeof formsContracts.$inferSelect | null> {
  const [row] = await db.select().from(formsContracts).where(eq(formsContracts.formId, formId)).orderBy(desc(formsContracts.publishedAt)).limit(1)
  return row ?? null
}

/**
 * Before a form is saved: field keys unique, none of what every form sends (`RESERVED_KEYS`) and none a page's or
 * form's own (`isBoundNameAllowed`); choice keys unique within their field; one field per purpose; a choice field
 * with choices. The keys' own shape is the slug field's. Its issues' paths are the data's (core puts `data.` before them).
 */
export const checkFormSave: SaveCheck = async (_tx, entry) => {
  const fields = (entry.data as FormData).fields ?? []
  const issues: { path: string, message: string }[] = []
  const keys = new Set<string>()
  const roles = new Set<string>()
  fields.forEach((field, at) => {
    if (field.key) {
      if (RESERVED_KEYS.has(field.key)) issues.push({ path: `fields.${at}.key`, message: 'This key is taken by what every form sends: choose another' })
      // The page names each control by its key: never one of the form's or the page's own (DOM clobbering), which the
      // renderer would leave out (SHADE decision 0014).
      else if (!isBoundNameAllowed(field.key)) issues.push({ path: `fields.${at}.key`, message: 'This key is a name the page or the form already uses: choose another (such as action-field)' })
      if (keys.has(field.key)) issues.push({ path: `fields.${at}.key`, message: 'Another field has this key' })
      keys.add(field.key)
    }
    if (field.role) {
      if (roles.has(field.role)) issues.push({ path: `fields.${at}.role`, message: 'Another field has this purpose' })
      roles.add(field.role)
    }
    if (field.kind === 'select' || field.kind === 'radio') {
      if (!field.choices?.length) issues.push({ path: `fields.${at}.choices`, message: 'Add the choices' })
      const choices = new Set<string>()
      field.choices?.forEach((choice, index) => {
        if (choice.key && choices.has(choice.key)) issues.push({ path: `fields.${at}.choices.${index}.key`, message: 'Another choice has this key' })
        if (choice.key) choices.add(choice.key)
      })
    }
  })
  return issues
}

/**
 * Before a form is published: a confirmation to the sender needs a field with the purpose email (batch FO1); once a
 * version was published, the form's key stays, and a field key keeps its kind (a field of another kind needs another
 * key). Compared with the version published last.
 */
export const checkFormPublish: PublishCheck = async (tx, entry) => {
  const data = entry.data as FormData
  const issues: { path: string, message: string }[] = []
  if (data.confirm && !(data.fields ?? []).some(field => field.role === 'email')) {
    issues.push({ path: 'data.confirm', message: 'A confirmation goes to the address the sender typed: give a field the purpose Email first.' })
  }
  const before = await latestContract(tx, entry.id)
  if (!before) return issues
  if (data.key !== before.key) issues.push({ path: 'data.key', message: 'Other plugins know the form by the key it had when it was published: change it back.' })
  const kinds = new Map(before.fields.map(field => [field.key, field.kind]))
  ;(data.fields ?? []).forEach((field, at) => {
    const was = field.key ? kinds.get(field.key) : undefined
    if (was && was !== field.kind) issues.push({ path: `data.fields.${at}.key`, message: 'This key was a field of another type when the form was published. Give the field a new key.' })
  })
  return issues
}
