/**
 * The plugin's permission names, each with its classes (decision 0050; none of them has any), registered at runtime by
 * the loader (manifest `permissions`). Building forms is the `forms-forms` collection's own actions; reading and
 * deleting what visitors sent is these, so a team member may handle the inbox without changing the forms.
 */
export const FORMS_ACTIONS = {
  'forms.submissions.read': [],
  'forms.submissions.delete': []
} as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    'forms.submissions.read': true
    'forms.submissions.delete': true
  }
}
