import { fileURLToPath } from 'node:url'
import { loadModules } from '@shadestack/module-sdk/testing'
import { checkComponent } from '@shadestack/module-website/sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import plugin from '../../module.ts'
import { STARTERS } from '../../server/starters.ts'

// The Form starter is a component the website editor takes as it is (review rendering 3): checked here, not first when
// an admin adds it.
describe('the starter components', () => {
  // Its data source and visitor route, which the starter reads and calls.
  beforeAll(async () => {
    // No database: the registry is all the check reads.
    await loadModules([plugin], { db: undefined as never, migrate: false, moduleDirs: { [plugin.name]: fileURLToPath(new URL('../..', import.meta.url)) } })
  })

  for (const starter of STARTERS) {
    it(`${starter.name} is a component the editor takes`, () => {
      expect(checkComponent(starter as never, { uses: STARTERS as never })).toEqual([])
    })
  }

  it('sends the form by its fields\' keys, with the form and the page\'s language, to the public route', () => {
    const tree = JSON.stringify(STARTERS[0]!.component.tree)
    expect(tree).toContain('"action":"callRoute","plugin":"forms","route":"/submit","method":"POST","form":true')
    // With the page it is on, for the inbox's "Sent from".
    expect(tree).toContain('"body":{"pageId":{"type":"path","root":"page","keys":["id"]}}')
    // With the answer to the module's proof-of-work challenge (FO7, ALTCHA).
    expect(tree).toContain('"challenge":true')
    for (const name of ['form', 'language', 'website', 'consent']) expect(tree).toContain(JSON.stringify({ kind: 'literal', value: name }))
    // Each control is named by its field's key, and tells the browser what it is for.
    expect(tree).toContain('"name":{"kind":"binding","expression":{"type":"path","root":"field","keys":["key"]}}')
    expect(tree).toContain('"autocomplete":{"kind":"binding","expression":{"type":"path","root":"field","keys":["autocomplete"]}}')
    expect(STARTERS[0]!.pick).toMatchObject({ source: 'forms.forms', parameter: 'form', prop: 'form' })
  })
})
