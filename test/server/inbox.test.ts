import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, deleteEntry, publishEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { followPublicPaths, getRetention, purgeExpired, refreshInstalledModuleSwitch, setModuleEnabled, tables, testInstance, updateEmailSettings, type TestInstance } from '@shadestack/module-sdk/testing'
// Pages and their addresses are the website module's (SHADE decision 0012): loaded beside this one for "Sent from".
import website from '@shadestack/module-website'
import { PAGES } from '@shadestack/module-website/collections'
import forms from '../../module.ts'
import { formsForms } from '../../server/collections.generated.sql.ts'
import { formsSubmissions } from '../../server/forms.sql.ts'
import { countUnread, deleteSubmission, deleteSubmissions, exportSubmissions, listSubmissionForms, listSubmissions, markSubmission, unreadInbox } from '../../server/inbox.ts'
import { submitSolved } from '../testing/fixtures.ts'

const modulesDir = fileURLToPath(new URL('../../..', import.meta.url))

const QUESTION = {
  title: 'Vraag',
  key: 'vraag',
  fields: [
    { label: 'Naam', kind: 'text', key: 'naam', required: true },
    { label: 'Onderwerp', kind: 'select', key: 'onderwerp', choices: [{ label: 'Reparatie', key: 'reparatie' }, { label: 'Vraag', key: 'vraag' }] },
    { label: 'Nieuwsbrief', kind: 'checkbox', key: 'nieuwsbrief' }
  ],
  submitLabel: 'Verstuur',
  successMessage: 'Dank je'
}

describe('the inbox', () => {
  let test: TestInstance

  beforeAll(async () => {
    test = await testInstance([forms], { modulesDir })
  })
  afterAll(() => test.close())
  beforeEach(async () => {
    await test.owner.delete(formsSubmissions)
    await test.owner.delete(formsForms)
    await test.owner.delete(tables.modules)
    await refreshInstalledModuleSwitch(test.owner)
    // Its notification email needs email set up before it can be switched on.
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Zuid', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    await setModuleEnabled(admin(), 'forms', { enabled: true })
  })

  const admin = (): ServiceContext => test.ctx('admin')

  async function withSubmissions(...names: string[]) {
    const entry = await createEntry(admin(), 'forms-forms', { data: QUESTION })
    await publishEntry(admin(), 'forms-forms', entry.id, {})
    for (const naam of names) await submitSolved(test.ctx(null), { form: entry.id, naam, onderwerp: 'reparatie', nieuwsbrief: false, website: '', elapsedMs: 9000 }, { ip: null })
    return entry.id
  }

  it('lists a form\'s submissions newest first, marks them read, and counts the new ones', async () => {
    const form = await withSubmissions('Ann', 'Bob')
    const listed = await listSubmissions(admin(), form, {})
    expect(listed.total).toBe(2)
    expect(listed.items.map(item => item.answers.map(answer => answer.value))).toEqual([['Bob', 'reparatie', false], ['Ann', 'reparatie', false]])
    expect(listed.items[0]).toMatchObject({ read: false, readAt: null, answers: [{ key: 'naam', label: 'Naam' }, { choice: 'Reparatie' }, { kind: 'checkbox' }] })
    expect(await countUnread(admin())).toEqual({ count: 2 })
    await markSubmission(admin(), form, listed.items[0]!.id, { read: true })
    expect(await countUnread(admin())).toEqual({ count: 1 })
    expect((await listSubmissions(admin(), form, {})).items[0]).toMatchObject({ read: true, readAt: expect.any(String) })
    expect((await listSubmissions(admin(), form, { unreadOnly: 'true' })).items.map(item => item.answers[0]!.value)).toEqual(['Ann'])
    expect(await listSubmissionForms(admin())).toEqual([{ id: form, title: 'Vraag', deleted: false, total: 2, unread: 1 }])
  })

  it('lists the unread ones for SHADE\'s Inbox, newest first, each opening its form\'s submissions', async () => {
    const form = await withSubmissions('Ann', 'Bob')
    const { items } = await unreadInbox(admin())
    // The form names no sender: its title, with the first answer as the line under it.
    expect(items).toEqual([
      { id: expect.any(String), title: 'Vraag', detail: 'Bob', at: expect.any(String), to: `/modules/forms/submissions?form=${form}` },
      { id: expect.any(String), title: 'Vraag', detail: 'Ann', at: expect.any(String), to: `/modules/forms/submissions?form=${form}` }
    ])
    await markSubmission(admin(), form, items[0]!.id, { read: true })
    expect((await unreadInbox(admin())).items.map(item => item.detail)).toEqual(['Ann'])
    await expect(unreadInbox(test.ctx('ai'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('keeps a deleted form\'s submissions reachable until they are deleted, all at once', async () => {
    const form = await withSubmissions('Ann')
    await deleteEntry(admin(), 'forms-forms', form)
    expect(await listSubmissionForms(admin())).toEqual([{ id: form, title: null, deleted: true, total: 1, unread: 1 }])
    expect(await deleteSubmissions(admin(), form)).toEqual({ deleted: 1 })
    expect(await listSubmissionForms(admin())).toEqual([])
  })

  it('exports a form\'s submissions as CSV, by key, a formula defused, and audits it', async () => {
    const form = await withSubmissions('=HYPERLINK("x")', 'Bob')
    const csv = await exportSubmissions(admin(), form)
    const lines = csv.slice(1).trim().split('\r\n')
    expect(lines[0]).toBe('Sent,Naam,Onderwerp,Nieuwsbrief')
    expect(lines[1]).toMatch(/^[^,]+,"'=HYPERLINK\(""x""\)",reparatie,no$/)
    const audit = await test.owner.select().from(tables.auditLog)
    expect(audit.find(entry => entry.action === 'forms.submissions.export')).toMatchObject({ targetId: form, meta: { count: 2 } })
  })

  it('lets editors read and delete what was sent, and never the AI', async () => {
    const form = await withSubmissions('Ann')
    const [first] = (await listSubmissions(test.ctx('editor'), form, {})).items
    await expect(listSubmissions(test.ctx('ai'), form, {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(exportSubmissions(test.ctx('ai'), form)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(deleteSubmission(test.ctx('editor'), form, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await deleteSubmission(test.ctx('editor'), form, first!.id)
    expect(await test.owner.select().from(formsSubmissions)).toEqual([])
  })

  it('removes submissions after their retention, a year by default and 30 days at least', async () => {
    expect((await getRetention(admin())).kinds.find(kind => kind.key === 'forms.submissions')).toMatchObject({ days: 365, minDays: 30 })
    await withSubmissions('Ann')
    await test.owner.update(formsSubmissions).set({ createdAt: new Date(Date.now() - 400 * 86_400_000) })
    await purgeExpired(admin())
    expect(await test.owner.select().from(formsSubmissions)).toEqual([])
  })
})

// "Sent from" (batch E3c): the Form starter sends the page it is on; the inbox names it while it has an address.
describe('the page a submission was sent from', () => {
  let test: TestInstance

  beforeAll(async () => {
    test = await testInstance([website, forms], { modulesDir })
    await refreshInstalledModuleSwitch(test.owner)
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Zuid', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    await setModuleEnabled(admin(), 'forms', { enabled: true })
  })
  afterAll(() => test.close())

  // The website module is loaded first: each context is the forms module's, as its routes give it.
  const admin = (): ServiceContext => test.ctx('admin', { plugin: 'forms' })
  const content = { version: 2, nodes: [] }

  it('names a page with an address, and keeps none for a page without one', async () => {
    const form = await createEntry(admin(), 'forms-forms', { data: QUESTION })
    await publishEntry(admin(), 'forms-forms', form.id, {})
    const contact = await createEntry(admin(), PAGES, { data: { title: 'Contact', slug: 'contact', content } })
    await publishEntry(admin(), PAGES, contact.id, {})
    await followPublicPaths(admin())
    // A draft has no address on the site: a visitor can't have sent it from there.
    const draft = await createEntry(admin(), PAGES, { data: { title: 'Nog niet af', slug: 'concept', content } })
    for (const [naam, pageId] of [['Ann', contact.id], ['Bob', draft.id]] as const) {
      await submitSolved(test.ctx(null, { plugin: 'forms' }), { form: form.id, naam, onderwerp: 'vraag', website: '', elapsedMs: 9000, pageId }, { ip: null })
    }
    const listed = await listSubmissions(admin(), form.id, {})
    expect(listed.items.map(item => [item.answers[0]!.value, item.pageId, item.pageTitle])).toEqual([['Bob', null, null], ['Ann', contact.id, 'Contact']])
  })
})
