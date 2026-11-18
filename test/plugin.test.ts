import { fileURLToPath } from 'node:url'
import { checkPluginTexts, validatePlugin } from '@shadestack/plugin-sdk/testing'
import { describe, expect, it } from 'vitest'
import forms from '../plugin.ts'

describe('forms manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validatePlugin(forms)).not.toThrow()
  })

  it('takes the CSV of submissions from a signed-in session only, never a token (decision 0006 point 12)', () => {
    const csv = forms.server?.routes?.find(route => route.path === '/forms/:id/submissions.csv')
    expect(csv).toMatchObject({ method: 'GET', personal: true })
    expect(csv?.auth ?? 'session').toBe('session')
  })

  it('has its texts in English and Dutch: admin texts, labels and error messages', () => {
    expect(checkPluginTexts(forms, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
