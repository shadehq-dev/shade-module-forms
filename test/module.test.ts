import { fileURLToPath } from 'node:url'
import { checkModuleTexts, validateModule } from '@shadestack/module-sdk/testing'
import { describe, expect, it } from 'vitest'
import forms from '../module.ts'

describe('forms manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validateModule(forms)).not.toThrow()
  })

  it('takes the CSV of submissions from a signed-in session only, never a token (decision 0010 point 14)', () => {
    const csv = forms.server?.routes?.find(route => route.path === '/forms/:id/submissions.csv')
    expect(csv).toMatchObject({ method: 'GET', personal: true })
    expect(csv?.auth ?? 'session').toBe('session')
  })

  it('has its texts in English and Dutch: admin texts, labels and error messages', () => {
    expect(checkModuleTexts(forms, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
