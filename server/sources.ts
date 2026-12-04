import { actAsModule, listPublicEntries, notFound, type DataSource, type ServiceContext } from '@shadestack/module-sdk/server'
import { toPublishedForm, type FormData, type PublishedFormAnswer } from '../shared/schema.ts'
import { FORMS } from './submit.ts'

/*
 * The published forms as a data source (SHADE decision 0008): what the Form starter shows, in the page's language, and
 * what any other frontend binds the same way (SHADE decision 0012 point 26: a module that offers a pick offers its data
 * source too). With `form` set, only that form; without it, every published form, by title (the starter's pick).
 */

export const FORMS_SOURCE = 'forms.forms'

export const formsSource: DataSource = {
  name: FORMS_SOURCE,
  label: 'Forms',
  description: 'Published forms, with their fields, to show and send on a page.',
  parameters: [
    { kind: 'relation', name: 'form', label: 'Form', to: FORMS }
  ],
  item: [
    { kind: 'text', name: 'title', label: 'Name' },
    {
      kind: 'repeater',
      name: 'fields',
      label: 'Fields',
      fields: [
        { kind: 'text', name: 'key', label: 'Key' },
        { kind: 'text', name: 'label', label: 'Label' },
        { kind: 'text', name: 'kind', label: 'Type' },
        { kind: 'text', name: 'autocomplete', label: 'Purpose' },
        { kind: 'toggle', name: 'required', label: 'Required' },
        { kind: 'text', name: 'help', label: 'Help text' },
        { kind: 'repeater', name: 'choices', label: 'Choices', fields: [{ kind: 'text', name: 'key', label: 'Key' }, { kind: 'text', name: 'label', label: 'Label' }] }
      ]
    },
    { kind: 'text', name: 'submitLabel', label: 'Button label' },
    { kind: 'text', name: 'successMessage', label: 'Message after sending' },
    { kind: 'text', name: 'consent', label: 'Consent checkbox' }
  ],
  resolve: async (ctx, parameters, { locale }) => {
    // Published forms are public content: read as the module itself, whoever renders the site.
    const reader = actAsModule(ctx)
    const only = typeof parameters.form === 'string' && parameters.form ? parameters.form : null
    const result = await listPublicEntries(reader, FORMS, { sort: 'title', perPage: 100, ...(locale ? { locale } : {}) })
    return result.items.filter(entry => !only || entry.id === only.toLowerCase()).map((entry) => {
      const form = toPublishedForm(entry.id, entry.data as FormData)
      return {
        id: entry.id,
        data: {
          title: form.title,
          // `autocomplete`: the field's purpose, or `off` for none (HTML's own word).
          fields: form.fields.map(field => ({ key: field.key, label: field.label, kind: field.kind, autocomplete: field.role ?? 'off', required: field.required, help: field.help, choices: field.choices })),
          submitLabel: form.submitLabel,
          successMessage: form.successMessage,
          consent: form.consent ?? ''
        },
        media: entry.media,
        links: entry.links
      }
    })
  }
}

/**
 * One published form by its key, in `language` (else the site's default), as any frontend draws it: the lead site
 * starter, or a site written by hand. NOT_FOUND for a key no published form has. Public content: read as the module.
 */
export async function publishedFormByKey(ctx: ServiceContext, key: string, language?: string): Promise<PublishedFormAnswer> {
  const result = await listPublicEntries(actAsModule(ctx), FORMS, { perPage: 100, ...(language ? { locale: language } : {}) })
  const entry = result.items.find(item => (item.data as FormData).key === key)
  if (!entry) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  const data = entry.data as FormData
  const form = toPublishedForm(entry.id, data)
  return { id: form.id, key: data.key ?? key, title: form.title, fields: form.fields, submitLabel: form.submitLabel, successMessage: form.successMessage, consent: form.consent }
}
