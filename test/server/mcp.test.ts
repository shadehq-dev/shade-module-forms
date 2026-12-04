import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createEntry, publishEntry, type ServiceContext } from '@shadestack/module-sdk/server'
import { refreshInstalledModuleSwitch, setModuleEnabled, tables, testInstance, updateEmailSettings, updateModuleSettings, type TestInstance } from '@shadestack/module-sdk/testing'
import forms from '../../module.ts'
import { formsForms } from '../../server/collections.generated.sql.ts'
import { formsSubmissions } from '../../server/forms.sql.ts'
import { formsTools } from '../../server/mcp.ts'
import { submitSolved } from '../testing/fixtures.ts'

const modulesDir = fileURLToPath(new URL('../../..', import.meta.url))

const CONTACT = {
  title: 'Contact',
  key: 'contact',
  fields: [
    { label: 'Naam', kind: 'text', key: 'naam', role: 'name', required: true },
    { label: 'E-mail', kind: 'email', key: 'e-mail', role: 'email', required: true },
    { label: 'Bericht', kind: 'textarea', key: 'bericht' }
  ],
  submitLabel: 'Verstuur',
  successMessage: 'Dank je'
}

// The AI's tools (E3b; Dimitri, 18 November 2026): read and triage only, the answers only while an admin allows them.
describe('the MCP tools', () => {
  let test: TestInstance

  beforeAll(async () => {
    test = await testInstance([forms], { modulesDir })
  })
  afterAll(() => test.close())
  beforeEach(async () => {
    await test.owner.delete(formsSubmissions)
    await test.owner.delete(formsForms)
    await test.owner.delete(tables.auditLog)
    await test.owner.delete(tables.modules)
    await refreshInstalledModuleSwitch(test.owner)
    await updateEmailSettings(admin(), { driver: 'smtp', fromName: 'Zuid', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    await setModuleEnabled(admin(), 'forms', { enabled: true })
  })

  const admin = (): ServiceContext => test.ctx('admin')
  const run = (name: string, input: Record<string, unknown>, role: 'admin' | 'editor' | 'ai' = 'ai') => {
    const { spec } = formsTools.find(tool => tool.spec.name === name)!
    return spec.handler(test.ctx(role), spec.input.parse(input))
  }
  const allowAnswers = (on: boolean) => updateModuleSettings(admin(), 'forms', { values: { aiAnswers: on } })

  /** A published contact form with one submission from Ann. */
  async function received() {
    const entry = await createEntry(admin(), 'forms-forms', { data: CONTACT })
    await publishEntry(admin(), 'forms-forms', entry.id, {})
    await submitSolved(test.ctx(null), { 'form': entry.id, 'naam': 'Ann de Vries', 'e-mail': 'ann@example.org', 'bericht': '', 'website': '', 'elapsedMs': 9000 }, { ip: null })
    const [row] = await test.owner.select().from(formsSubmissions)
    return { form: entry.id, submission: row!.id }
  }
  const answerReads = async () => (await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'forms.ai.answers')

  it('are read-only for the AI, but marking read, and never open to the inbox\'s own actions', () => {
    expect(formsTools.map(tool => [tool.spec.name, tool.spec.action, tool.spec.readOnly, tool.exposure])).toEqual([
      ['forms_list', 'forms.ai.read', true, 'safe-for-ai'],
      ['forms_submissions', 'forms.ai.read', true, 'safe-for-ai'],
      ['forms_submission', 'forms.ai.read', true, 'safe-for-ai'],
      ['forms_mark_read', 'forms.ai.triage', false, 'safe-for-ai']
    ])
    expect(forms.permissions?.grants?.ai).toEqual(['forms.ai.read', 'forms.ai.triage'])
  })

  it('show which form, when, read or not and what was filled in, never the answers, by default', async () => {
    const { form, submission } = await received()
    expect(await run('forms_list', {})).toEqual({ answersAllowed: false, forms: [{ id: form, title: 'Contact', total: 1, unread: 1 }] })
    const listed = await run('forms_submissions', { form }) as { answersAllowed: boolean, submissions: Record<string, unknown>[] }
    expect(listed.answersAllowed).toBe(false)
    expect(listed.submissions).toEqual([expect.objectContaining({ id: submission, formId: form, read: false, filled: [{ key: 'naam', kind: 'text' }, { key: 'e-mail', kind: 'email' }] })])
    const one = await run('forms_submission', { submission })
    for (const answer of [listed, one]) {
      expect(JSON.stringify(answer)).not.toContain('Ann de Vries')
      expect(JSON.stringify(answer)).not.toContain('ann@example.org')
    }
    expect(await answerReads()).toEqual([])
  })

  it('give the answers only while an admin allows it, each read in the audit log, and stop at once when it is off', async () => {
    const { form, submission } = await received()
    await allowAnswers(true)
    const one = await run('forms_submission', { submission }) as { answersAllowed: boolean, submission: { answers: unknown[] } }
    expect(one.answersAllowed).toBe(true)
    expect(one.submission.answers).toEqual([
      { key: 'naam', kind: 'text', label: 'Naam', value: 'Ann de Vries' },
      { key: 'e-mail', kind: 'email', label: 'E-mail', value: 'ann@example.org' },
      { key: 'bericht', kind: 'textarea', label: 'Bericht', value: null }
    ])
    expect(JSON.stringify(await run('forms_submissions', { form }))).toContain('Ann de Vries')
    expect((await answerReads()).map(entry => entry.meta)).toEqual([{ submissions: [submission] }, { submissions: [submission] }])

    await allowAnswers(false)
    expect(JSON.stringify(await run('forms_submission', { submission }))).not.toContain('Ann de Vries')
    expect(JSON.stringify(await run('forms_submissions', { form }))).not.toContain('ann@example.org')
    expect(await answerReads()).toHaveLength(2)
  })

  it('mark submissions read, the AI\'s only change, and refuse a team member without the AI\'s actions', async () => {
    const { submission } = await received()
    expect(await run('forms_mark_read', { submissions: [submission] })).toEqual({ marked: 1 })
    const [row] = await test.owner.select({ readAt: formsSubmissions.readAt }).from(formsSubmissions).where(eq(formsSubmissions.id, submission))
    expect(row?.readAt).toBeInstanceOf(Date)
    await expect(run('forms_submissions', { form: submission }, 'editor')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
