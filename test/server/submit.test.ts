import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import * as z from 'zod'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { contactEmail, createEntry, getEntry, publishEntry, saveEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { createChannel, erasePersonalData, followLink, findPersonalData, refreshInstalledModuleSwitch, runQueuedJobs, setChannelSeams, setModuleEnabled, tables, testInstance, updateEmailSettings, type EmailDriver, type TestInstance } from '@shadestack/module-sdk/testing'
import forms from '../../module.ts'
import { formsForms } from '../../server/collections.generated.sql.ts'
import { formsContracts, formsSubmissions } from '../../server/forms.sql.ts'
import { publishedFormByKey } from '../../server/sources.ts'
import { submitSolved, solvedChallenge } from '../testing/fixtures.ts'
import { submitForm } from '../../server/submit.ts'
import { CONFIRMATIONS_PER_HOUR, unlinked } from '../../server/confirmation.ts'

const modulesDir = fileURLToPath(new URL('../../..', import.meta.url))

/** A contact form: a name, an address with purpose `email`, a choice, a number, a checkbox, and consent. */
const CONTACT = {
  title: 'Contact',
  key: 'contact',
  fields: [
    { label: 'Naam', kind: 'text', key: 'naam', role: 'name', required: true },
    { label: 'E-mail', kind: 'email', key: 'e-mail', role: 'email', required: true },
    { label: 'Fiets', kind: 'radio', key: 'fiets', required: true, choices: [{ label: 'E-bike', key: 'e-bike' }, { label: 'Stadsfiets', key: 'stadsfiets' }] },
    { label: 'Aantal', kind: 'number', key: 'aantal', required: false },
    { label: 'Terugbellen', kind: 'checkbox', key: 'terugbellen', required: false }
  ],
  submitLabel: 'Verstuur',
  successMessage: 'Dank je',
  consent: 'Ik ga akkoord met de privacyverklaring.',
  notify: 'winkel@voorbeeld.test'
}

/** What a visitor sends: the controls by key, how long the form was open, the consent text and the page's language. */
const sent = (form: string, values: Record<string, string | boolean> = {}) => ({
  form,
  'naam': 'Ann de Vries',
  'e-mail': 'Ann@Example.org',
  'fiets': 'e-bike',
  'aantal': '2,5',
  'terugbellen': true,
  'website': '',
  'elapsedMs': 9000,
  'consent': CONTACT.consent,
  'language': 'nl',
  ...values
})

describe('sending a form', () => {
  let test: TestInstance
  let mail: Parameters<EmailDriver['send']>[0][]

  beforeAll(async () => {
    test = await testInstance([forms], {
      modulesDir,
      site: { siteName: 'Fietsenmaker Zuid' },
      context: () => ({ adminUrl: 'https://admin.voorbeeld.test', mail: { send: async (message) => {
        mail.push(message)
      } } })
    })
  })
  afterAll(() => test.close())
  beforeEach(async () => {
    mail = []
    await test.owner.delete(formsSubmissions)
    await test.owner.delete(formsContracts)
    await test.owner.delete(formsForms)
    await test.owner.delete(tables.events)
    await test.owner.delete(tables.contacts)
    await test.owner.delete(tables.modules)
    await refreshInstalledModuleSwitch(test.owner)
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Zuid', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    await setModuleEnabled(admin(), 'forms', { enabled: true })
  })

  const admin = (): ServiceContext => test.ctx('admin')
  const visitor = (): ServiceContext => test.ctx(null)

  /** What the team's chats got (SHADE decision 0013): the stand-in network's requests. */
  const chats: { url: string, body: string }[] = []
  beforeAll(() => setChannelSeams({
    resolve: async () => ['8.8.8.8'],
    send: async (url, request) => {
      chats.push({ url: url.toString(), body: new TextDecoder().decode(request.body ?? new Uint8Array()) })
      return new Response('ok', { status: 200 })
    }
  }))
  afterAll(() => setChannelSeams({}))

  /** A published contact form, with `data` over the default. */
  async function published(data: Record<string, unknown> = {}) {
    const entry = await createEntry(admin(), 'forms-forms', { data: { ...CONTACT, ...data } })
    return publishEntry(admin(), 'forms-forms', entry.id, {})
  }

  it('tells the team\'s chats that a form was sent, with when and a link to it, never the answers', async () => {
    const form = await published()
    await createChannel(admin(), { transport: 'discord', name: 'Team', url: 'https://discord.voorbeeld.test/api/webhooks/1/abc', kinds: ['forms.submission'] })
    chats.length = 0
    await submitSolved(visitor(), sent(form.id), { ip: '203.0.113.9' })
    await runQueuedJobs(admin())
    expect(chats).toHaveLength(1)
    const embed = JSON.parse(chats[0]!.body).embeds[0]
    // In the site's language, with the inbox's address for this form.
    expect(embed).toMatchObject({ title: 'Een formulier is verstuurd: Contact', url: `https://admin.voorbeeld.test/modules/forms/submissions?form=${form.id}` })
    expect(embed.fields.map((field: { name: string }) => field.name)).toEqual(['Formulier', 'Verstuurd'])
    for (const answer of ['Ann de Vries', 'Ann@Example.org', 'e-bike']) expect(chats[0]!.body).not.toContain(answer)
  })

  it('keeps the answers by key in one shape per kind, linked to an unconfirmed contact, and emits one event', async () => {
    const form = await published()
    expect(await submitSolved(visitor(), sent(form.id), { ip: '203.0.113.9' })).toEqual({ ok: true })
    const [row] = await test.owner.select({ row: formsSubmissions, email: contactEmail(formsSubmissions.contactId) }).from(formsSubmissions)
    expect(row!.row.answers).toEqual([
      { key: 'naam', kind: 'text', role: 'name', label: 'Naam', value: 'Ann de Vries', choice: null },
      { key: 'e-mail', kind: 'email', role: 'email', label: 'E-mail', value: 'Ann@Example.org', choice: null },
      { key: 'fiets', kind: 'radio', role: null, label: 'Fiets', value: 'e-bike', choice: 'E-bike' },
      { key: 'aantal', kind: 'number', role: null, label: 'Aantal', value: 2.5, choice: null },
      { key: 'terugbellen', kind: 'checkbox', role: null, label: 'Terugbellen', value: true, choice: null }
    ])
    expect(row!.row).toMatchObject({ formId: form.id, versionId: form.meta.publishedVersionId, language: 'nl', consent: { text: CONTACT.consent } })
    // The IP only as a keyed hash; the contact by its normalised address, not confirmed by a form.
    expect(row!.row.ipHash).toMatch(/^[0-9a-f]{16,}$/)
    expect(row!.email).toBe('ann@example.org')
    const [contact] = await test.owner.select().from(tables.contacts)
    expect(contact!.confirmedAt).toBeNull()

    const events = (await test.owner.select().from(tables.events)).filter(event => event.source === 'forms')
    expect(events.map(event => event.name)).toEqual(['forms.submission.received'])
    // Answers without their labels, by key: a subscriber filters on the form's key and checks its version's contract.
    expect(events[0]!.data).toEqual({
      id: row!.row.id,
      form: { id: form.id, key: 'contact', version: form.meta.publishedVersionId },
      language: 'nl',
      answers: [
        { key: 'naam', kind: 'text', role: 'name', value: 'Ann de Vries' },
        { key: 'e-mail', kind: 'email', role: 'email', value: 'Ann@Example.org' },
        { key: 'fiets', kind: 'radio', role: null, value: 'e-bike' },
        { key: 'aantal', kind: 'number', role: null, value: 2.5 },
        { key: 'terugbellen', kind: 'checkbox', role: null, value: true }
      ],
      consent: row!.row.consent
    })
  })

  it('stores a JSON Schema per published version, which the answers it took pass', async () => {
    const form = await published()
    await submitSolved(visitor(), sent(form.id), { ip: null })
    const [contract] = await test.owner.select().from(formsContracts).where(eq(formsContracts.formId, form.id))
    expect(contract).toMatchObject({ versionId: form.meta.publishedVersionId, key: 'contact', fields: [{ key: 'naam', kind: 'text' }, { key: 'e-mail', kind: 'email' }, { key: 'fiets', kind: 'radio', choices: ['e-bike', 'stadsfiets'] }, { key: 'aantal', kind: 'number' }, { key: 'terugbellen', kind: 'checkbox' }] })
    const [event] = (await test.owner.select().from(tables.events)).filter(row => row.source === 'forms')
    const schema = z.fromJSONSchema(contract!.schema)
    expect(schema.safeParse((event!.data as { answers: unknown }).answers).success).toBe(true)
    // Another value shape, or a choice the form doesn't have, doesn't pass.
    expect(schema.safeParse([{ key: 'fiets', kind: 'radio', role: null, value: 'bakfiets' }]).success).toBe(false)
  })

  it('takes a form only with a proof-of-work answer of this instance, each answer once (ALTCHA)', async () => {
    const form = await published()
    const stored = async () => (await test.owner.select().from(formsSubmissions)).length
    // Without an answer, or with one made up, it pretends to take it and keeps nothing.
    expect(await submitForm(visitor(), sent(form.id), { ip: null })).toEqual({ ok: true })
    const fake = btoa(JSON.stringify({ algorithm: 'SHA-256', challenge: 'ab', number: 1, salt: 'x', signature: 'cd' }))
    expect(await submitForm(visitor(), { ...sent(form.id), altcha: fake }, { ip: null })).toEqual({ ok: true })
    expect(await stored()).toBe(0)
    const answer = await solvedChallenge(visitor())
    await submitForm(visitor(), { ...sent(form.id), altcha: answer }, { ip: null })
    expect(await stored()).toBe(1)
    // The same answer again is a replay: kept once.
    expect(await submitForm(visitor(), { ...sent(form.id), altcha: answer }, { ip: null })).toEqual({ ok: true })
    expect(await stored()).toBe(1)
  })

  it('sends the sender a confirmation when the form asks: a copy cut to a preview, nothing clickable, and a link that confirms the address once', async () => {
    // A confirmation needs a field with the purpose email.
    const noAddress = await createEntry(admin(), 'forms-forms', { data: { ...CONTACT, key: 'zonder', confirm: true, fields: CONTACT.fields.filter(field => field.role !== 'email') } })
    await expect(publishEntry(admin(), 'forms-forms', noAddress.id, {})).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.confirm' }] })
    const form = await published({ confirm: true, notify: '', fields: [...CONTACT.fields, { label: 'Bericht', kind: 'textarea', key: 'bericht' }] })
    const long = `Kijk op https://spam.example/winst of www.spam.example ${'x'.repeat(300)}`
    await submitSolved(visitor(), sent(form.id, { bericht: long }), { ip: '203.0.113.9' })
    await expect.poll(() => mail.length).toBe(1)
    expect(mail[0]).toMatchObject({ to: ['Ann@Example.org'], subject: 'We hebben je bericht ontvangen: Contact' })
    const text = mail[0]!.text!
    expect(text).toContain('Ann de Vries')
    expect(text).toContain('https[:]//spam[.]example/winst of www[.]spam[.]example')
    expect(text).not.toContain('x'.repeat(250))
    // The link confirms the contact; the next confirmation has none.
    const link = /(https?:\/\/\S+)/.exec(text.split('Open deze link')[1] ?? '')?.[1]
    expect(link).toBeTruthy()
    expect(await followLink(visitor(), link!)).toMatchObject({ status: 'closed', title: 'Je adres is bevestigd' })
    const [contact] = await test.owner.select().from(tables.contacts)
    expect(contact!.confirmedAt).not.toBeNull()
    await submitSolved(visitor(), sent(form.id), { ip: '203.0.113.10' })
    await expect.poll(() => mail.length).toBe(2)
    expect(mail[1]!.text).not.toContain('Open deze link')
  })

  it('sends at most about three confirmations an hour per visitor and per address', async () => {
    const form = await published({ confirm: true, notify: '' })
    for (let at = 0; at < CONFIRMATIONS_PER_HOUR + 2; at++) {
      await submitSolved(visitor(), sent(form.id, { 'e-mail': `ann${at}@example.org` }), { ip: '203.0.113.20' })
      await expect.poll(() => mail.length).toBe(Math.min(at + 1, CONFIRMATIONS_PER_HOUR))
    }
    // Other visitors, but one address: three confirmations, then none.
    for (let at = 0; at < CONFIRMATIONS_PER_HOUR + 1; at++) await submitSolved(visitor(), sent(form.id, { 'e-mail': 'bob@example.org' }), { ip: `203.0.113.${30 + at}` })
    await expect.poll(() => mail.filter(message => message.to.includes('bob@example.org')).length).toBe(CONFIRMATIONS_PER_HOUR)
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(mail.filter(message => message.to.includes('bob@example.org'))).toHaveLength(CONFIRMATIONS_PER_HOUR)
  })

  it('makes no link of what a visitor typed', () => {
    expect(unlinked('Zie http://a.example/x, ann@example.org of spam.com.')).toBe('Zie http[:]//a[.]example/x, ann@example[.]org of spam[.]com.')
    expect(unlinked('Versie 2.5 en v1.2.3')).toBe('Versie 2.5 en v1.2.3')
  })

  it('emails the form\'s addresses the answers, a choice by its label, with the sender as the reply-to', async () => {
    const form = await published()
    await submitSolved(visitor(), sent(form.id), { ip: null })
    await expect.poll(() => mail.length).toBe(1)
    expect(mail[0]).toMatchObject({ to: ['winkel@voorbeeld.test'], replyTo: 'Ann@Example.org', subject: 'Contact via Fietsenmaker Zuid' })
    expect(mail[0]!.text).toContain('Fiets:\nE-bike')
    expect(mail[0]!.text).toContain('Terugbellen:\nJa')
    // Its time kept for the inbox's history.
    await expect.poll(async () => (await test.owner.select({ notifiedAt: formsSubmissions.notifiedAt }).from(formsSubmissions))[0]?.notifiedAt).toBeInstanceOf(Date)
  })

  it('refuses what the form doesn\'t take, every field at once, in the page\'s language', async () => {
    const form = await published()
    await expect(submitSolved(visitor(), sent(form.id, { 'naam': '', 'e-mail': 'geen adres', 'fiets': 'bakfiets', 'aantal': 'veel', 'language': 'en' }), { ip: null })).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [
        { path: 'values.naam', message: 'Required' },
        { path: 'values.e-mail', message: 'Not a valid email address' },
        { path: 'values.fiets', message: 'Not a valid choice' },
        { path: 'values.aantal', message: 'Not a valid number' }
      ]
    })
    // Consent asked for: its text, in one of the form's languages.
    await expect(submitSolved(visitor(), sent(form.id, { consent: 'Iets anders' }), { ip: null })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'consent' }] })
    expect(await test.owner.select().from(formsSubmissions)).toEqual([])
  })

  it('drops spam quietly and takes only published forms', async () => {
    const form = await published()
    expect(await submitSolved(visitor(), sent(form.id, { website: 'https://spam.example' }), { ip: null })).toEqual({ ok: true })
    expect(await submitSolved(visitor(), { ...sent(form.id), elapsedMs: 500 }, { ip: null })).toEqual({ ok: true })
    expect(await test.owner.select().from(formsSubmissions)).toEqual([])
    const draft = await createEntry(admin(), 'forms-forms', { data: { ...CONTACT, key: 'concept' } })
    await expect(submitSolved(visitor(), sent(draft.id), { ip: null })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(submitSolved(visitor(), sent('00000000-0000-4000-8000-000000000000'), { ip: null })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('keeps keys unique, out of what every form sends, and one field per purpose (save check)', async () => {
    const twice = { ...CONTACT, fields: [CONTACT.fields[0], { ...CONTACT.fields[1], key: 'naam' }] }
    await expect(createEntry(admin(), 'forms-forms', { data: twice })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.1.key', message: 'Another field has this key' }] })
    await expect(createEntry(admin(), 'forms-forms', { data: { ...CONTACT, fields: [{ ...CONTACT.fields[0], key: 'website' }] } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.0.key' }] })
    // The page names each control by its key: never one the form or the page already has (DOM clobbering).
    for (const key of ['action', 'submit']) {
      await expect(createEntry(admin(), 'forms-forms', { data: { ...CONTACT, fields: [{ ...CONTACT.fields[0], key }] } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.0.key', message: 'This key is a name the page or the form already uses: choose another (such as action-field)' }] })
    }
    await expect(createEntry(admin(), 'forms-forms', { data: { ...CONTACT, fields: [CONTACT.fields[1], { ...CONTACT.fields[0], role: 'email' }] } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.1.role' }] })
    await expect(createEntry(admin(), 'forms-forms', { data: { ...CONTACT, fields: [{ label: 'Fiets', kind: 'select', key: 'fiets', choices: [{ label: 'A', key: 'a' }, { label: 'B', key: 'a' }] }] } })).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.0.choices.1.key' }] })
  })

  it('keeps a published form\'s key, and a field\'s key to its kind (publish check)', async () => {
    const form = await published()
    // The contract is kept when the version goes live (the publish event, heard as a queued subscription), as well as
    // when it is first sent to.
    await runQueuedJobs(admin())
    expect(await test.owner.select().from(formsContracts)).toHaveLength(1)
    const changed = async (data: Record<string, unknown>) => saveEntry(admin(), 'forms-forms', form.id, { data: { ...CONTACT, ...data }, baseVersionId: (await getEntry(admin(), 'forms-forms', form.id)).meta.latestVersionId })
    const kind = await changed({ fields: [{ ...CONTACT.fields[0], kind: 'textarea' }, ...CONTACT.fields.slice(1)] })
    await expect(publishEntry(admin(), 'forms-forms', form.id, { versionId: kind.meta.latestVersionId! } as never)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.fields.0.key' }] })
    const key = await changed({ key: 'contact-2' })
    await expect(publishEntry(admin(), 'forms-forms', form.id, { versionId: key.meta.latestVersionId! } as never)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.key' }] })
    // A renamed label, a new field and a removed one are fine.
    const fine = await changed({ fields: [{ ...CONTACT.fields[0], label: 'Je naam' }, CONTACT.fields[1], { label: 'Vraag', kind: 'textarea', key: 'vraag' }] })
    await expect(publishEntry(admin(), 'forms-forms', form.id, { versionId: fine.meta.latestVersionId! } as never)).resolves.toBeTruthy()
  })

  it('gives a published form by its key, as a frontend draws it, never where it is emailed', async () => {
    const form = await published()
    const found = await publishedFormByKey(visitor(), 'contact')
    expect(found).toMatchObject({ id: form.id, key: 'contact', title: 'Contact', submitLabel: 'Verstuur', consent: CONTACT.consent })
    expect(found.fields.map(field => [field.key, field.kind, field.role])).toEqual([['naam', 'text', 'name'], ['e-mail', 'email', 'email'], ['fiets', 'radio', null], ['aantal', 'number', null], ['terugbellen', 'checkbox', null]])
    expect(JSON.stringify(found)).not.toContain('winkel@voorbeeld.test')
    await expect(publishedFormByKey(visitor(), 'onbekend')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A draft has no published version to show.
    await createEntry(admin(), 'forms-forms', { data: { ...CONTACT, key: 'concept' } })
    await expect(publishedFormByKey(visitor(), 'concept')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('finds and erases a person\'s submissions through their contact', async () => {
    const form = await published()
    await submitSolved(visitor(), sent(form.id), { ip: null })
    await submitSolved(visitor(), sent(form.id, { 'e-mail': 'bob@example.org' }), { ip: null })
    const found = await findPersonalData(admin(), { email: 'ann@example.org' })
    expect(found.kinds.find(kind => kind.key === 'forms.submissions')?.records).toEqual([expect.objectContaining({ email: 'ann@example.org', form: form.id })])
    await erasePersonalData(admin(), { email: 'ann@example.org' })
    expect((await test.owner.select({ email: contactEmail(formsSubmissions.contactId) }).from(formsSubmissions)).map(row => row.email)).toEqual(['bob@example.org'])
  })
})
