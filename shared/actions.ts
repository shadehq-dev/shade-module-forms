/**
 * The module's permission names, each with its classes (decision 0010; none of them has any), registered at runtime by
 * the loader (manifest `permissions`). Building forms is the `forms-forms` collection's own actions; reading and
 * deleting what visitors sent is these, so a team member may handle the inbox without changing the forms.
 */
export const FORMS_ACTIONS = {
  'forms.submissions.read': [],
  'forms.submissions.delete': [],
  /**
   * The AI's tools (E3b): reading which form, when, read or not and which fields were filled in (the answers only while
   * an admin allows them in the module's settings, `aiAnswers`), and marking submissions read (triage).
   */
  'forms.ai.read': [],
  'forms.ai.triage': []
} as const

declare module '@shadestack/module-sdk/shared' {
  interface ActionRegistry {
    'forms.submissions.read': true
    'forms.submissions.delete': true
    'forms.ai.read': true
    'forms.ai.triage': true
  }
}
