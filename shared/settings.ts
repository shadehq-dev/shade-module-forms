import type { FieldDescriptor, InferSettings } from '@shadestack/module-sdk/shared'

/**
 * The module's settings (the Modules page's form), read typed with their defaults through SHADE's `getModuleSettings`.
 * One so far: whether the AI's tools may read what visitors sent (Dimitri, 18 November 2026). Off by default: the
 * tools then see which form, when, read or not and which fields were filled in, never the answers.
 */
export const SETTINGS_FIELDS = [
  { kind: 'toggle', name: 'aiAnswers', label: 'forms.settings.aiAnswers', help: 'forms.settings.aiAnswersHelp', defaultValue: false }
] as const satisfies readonly FieldDescriptor[]

/** The settings' values as SHADE gives them: every field, a stored value that fits or else its default. */
export type FormsSettingValues = InferSettings<typeof SETTINGS_FIELDS>
