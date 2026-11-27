import { defineCollection } from '@shadestack/plugin-sdk/shared'
import { FIELD_KINDS, FIELD_ROLES, KIND_LABELS, ROLE_LABELS } from './schema.ts'

/*
 * The forms editors build (SHADE decision 0002 point 3: forms are a plugin): versioned content, so a form is changed in
 * a draft and goes live when it is published. A page shows one through the Form starter; what visitors send is kept in
 * the plugin's inbox (`forms_submissions`).
 *
 * Every field and every choice has a key (`bike-type`, `e-bike`): what a submission's answers are stored and sent under
 * (the event `forms.submission.received`). It follows the label until the form is published, then stays, so renaming
 * a label never changes it; publishing refuses a key whose kind changed (`server/contract.ts`).
 */
export const forms = defineCollection({
  slug: 'forms-forms',
  // Its own, not shared (decision 0012): no other plugin may list its actions in `uses`. The plugin's own actor reads
  // it to check what visitors send; what they sent is the plugin's own actions (`forms.submissions.*`).
  labels: { singular: 'Form', plural: 'Forms' },
  titleField: 'title',
  fields: [
    { kind: 'text', name: 'title', label: 'Name', required: true, maxLength: 120, help: 'For you; visitors do not see it.' },
    { kind: 'slug', name: 'key', label: 'Key', required: true, unique: true, from: 'title', translatable: false, help: 'What other plugins know the form by. Stays the same once the form is published.' },
    {
      kind: 'repeater',
      name: 'fields',
      label: 'Fields',
      min: 1,
      max: 30,
      itemLabel: 'label',
      addLabel: 'Add field',
      fields: [
        { kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 120 },
        {
          kind: 'select',
          name: 'kind',
          label: 'Type',
          required: true,
          translatable: false,
          defaultValue: 'text',
          options: FIELD_KINDS.map(kind => ({ label: KIND_LABELS[kind], value: kind }))
        },
        { kind: 'toggle', name: 'required', label: 'Required', translatable: false },
        {
          kind: 'repeater',
          name: 'choices',
          label: 'Choices',
          max: 50,
          itemLabel: 'label',
          addLabel: 'Add choice',
          showIf: { field: 'kind', in: ['select', 'radio'] },
          fields: [
            { kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 200 },
            { kind: 'slug', name: 'key', label: 'Key', required: true, from: 'label', translatable: false, help: 'What the choice is sent as. Stays the same once the form is published.' }
          ]
        },
        { kind: 'text', name: 'help', label: 'Help text', maxLength: 200 },
        { kind: 'slug', name: 'key', label: 'Key', required: true, from: 'label', translatable: false, help: 'What the answer is sent under. Stays the same once the form is published; another type needs another key.' },
        {
          kind: 'select',
          name: 'role',
          label: 'Purpose',
          translatable: false,
          help: 'What the answer is, for browsers filling it in and for other plugins. One field per purpose.',
          options: FIELD_ROLES.map(role => ({ label: ROLE_LABELS[role], value: role }))
        }
      ]
    },
    { kind: 'text', name: 'submitLabel', label: 'Button label', required: true, maxLength: 40, defaultValue: 'Send' },
    { kind: 'textarea', name: 'successMessage', label: 'Message after sending', required: true, maxLength: 300, defaultValue: 'Thank you! We received your message.' },
    // On the form, not the page, so the server can require it.
    { kind: 'text', name: 'consent', label: 'Consent checkbox', maxLength: 300, help: 'Empty: no checkbox. Otherwise visitors must tick it to send the form, and what they agreed to is kept with the submission.' },
    { kind: 'textarea', name: 'notify', label: 'Email submissions to', maxLength: 1000, translatable: false, help: 'Email addresses, separated by commas. Empty: submissions are only kept in the admin.' },
    // Batch FO1: off by default; needs a field with the purpose email, which the publish check holds it to.
    { kind: 'toggle', name: 'confirm', label: 'Send the sender a confirmation', translatable: false, help: 'An email to the address they typed, with a copy of what they sent and a link to confirm the address. At most about three an hour per visitor and per address; never marketing. Needs a field with the purpose Email.' }
  ],
  admin: { section: 'content', group: 'Content', icon: 'i-lucide-clipboard-list', listColumns: ['title', 'status', 'updatedAt'], defaultSort: '-updatedAt' },
  // Where submissions go is not the site's business.
  publicApi: { fields: ['title', 'key', 'fields', 'submitLabel', 'successMessage', 'consent'] }
})
