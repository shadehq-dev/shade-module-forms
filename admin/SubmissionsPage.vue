<script setup lang="ts">
import '../shared/actions'
import type { Answer, Submission, SubmissionForm } from '../shared/schema'
import { submissionHistory } from './submission-history'

/**
 * The forms plugin's inbox, at /plugins/forms/submissions: what visitors sent through the forms. Pick a form, read its
 * submissions (newest first, one column per field), download them as CSV, or delete one when someone asks. New
 * submissions are marked, can be shown alone, marked read or unread, and answered by email (the answer with purpose
 * `email`, else the first that is an address). Opening one shows it beside the list (a sheet on a phone) with every
 * answer and what happened to it, and marks it read. The selector lists every form, and deleted forms that still have
 * submissions: those can be read, downloaded and deleted all at once. Built from the admin patterns (decision 0009
 * point 16): `PageHeader`, `ListDetail`, `StatusBadge`, `KeyValue` and `Timeline`.
 */
const READ = 'forms.submissions.read'
const DELETE = 'forms.submissions.delete'
const API = '/api/plugins/forms'

const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const route = useRoute()
const router = useRouter()
useSeoMeta({ title: () => t('forms.submissions.title') })

const { data: forms, refresh: refreshForms } = await useFetch<SubmissionForm[]>(`${API}/forms`, { default: () => [] })
const formId = computed({
  get: () => String(route.query.form ?? '') || forms.value[0]?.id || '',
  set: id => router.replace({ query: { form: id } })
})
const page = ref(1)
const unreadOnly = ref(false)
watch([formId, unreadOnly], () => {
  page.value = 1
})
const { data: submissions, error, refresh } = await useFetch<{ items: Submission[], total: number, page: number, perPage: number }>(() => `${API}/forms/${formId.value}/submissions`, {
  query: { page, perPage: 20, unreadOnly },
  immediate: !!formId.value,
  watch: [formId],
  default: () => ({ items: [], total: 0, page: 1, perPage: 20 })
})

const items = computed(() => forms.value.map(form => ({
  label: form.deleted ? t('forms.submissions.deletedForm', { count: form.total }) : `${form.title || t('forms.submissions.untitled')}${form.unread ? ` (${form.unread})` : ''}`,
  value: form.id
})))
const current = computed(() => forms.value.find(form => form.id === formId.value))
const lead = computed(() => current.value ? t('forms.submissions.lead', { total: current.value.total, unread: current.value.unread }) : undefined)

const selectedId = ref<string | null>(null)
const selected = computed(() => submissions.value.items.find(submission => submission.id === selectedId.value) ?? null)
/** Whether a submission is open beside the list (or as a sheet); closing it forgets which. */
const open = computed({
  get: () => !!selected.value,
  set: (value: boolean) => {
    if (!value) selectedId.value = null
  }
})
watch(formId, () => {
  selectedId.value = null
})
/** Opens a submission, and marks it read: opening it in the admin is what read means. */
function select(submission: Submission) {
  selectedId.value = submission.id
  if (!submission.read) void mark(submission, true)
}

/** Deletes every submission of the chosen form (a deleted form's, typically). */
async function removeAll() {
  const ok = await confirm({
    title: t('forms.submissions.deleteAll.title', { count: submissions.value.total }),
    description: t('forms.submissions.deleteAll.description'),
    confirmLabel: t('forms.submissions.deleteAll.confirm'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`${API}/forms/${formId.value}/submissions`, { method: 'DELETE' })
    toast.add({ title: t('forms.submissions.deleteAll.done'), color: 'success' })
    await Promise.all([refresh(), refreshForms()])
    if (current.value?.deleted || !current.value) await router.replace({ query: {} })
  } catch (error) {
    toast.add({ title: t('forms.submissions.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** One column per field, by key, headed by its label in the newest submission, in that submission's order. */
const fieldColumns = computed(() => {
  const seen = new Map<string, string>()
  for (const submission of submissions.value.items) for (const answer of submission.answers) if (!seen.has(answer.key)) seen.set(answer.key, answer.label)
  return [...seen].map(([key, label]) => ({ key, label }))
})

async function remove(submission: Submission) {
  const ok = await confirm({ title: t('forms.submissions.delete.title'), description: t('forms.submissions.delete.description'), confirmLabel: t('forms.submissions.delete.confirm'), danger: true })
  if (!ok) return
  try {
    await $fetch(`${API}/forms/${formId.value}/submissions/${submission.id}`, { method: 'DELETE' })
    toast.add({ title: t('forms.submissions.delete.done'), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('forms.submissions.delete.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Marks a submission read or unread. */
async function mark(submission: Submission, read: boolean) {
  try {
    await $fetch(`${API}/forms/${formId.value}/submissions/${submission.id}/read`, { method: 'PUT', body: { read } })
    // The form's count of new ones too (the selector and the header).
    await Promise.all([refresh(), refreshForms()])
  } catch (error) {
    toast.add({ title: t('forms.submissions.markFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** A reply by email: to the answer with purpose `email`, else the first that is an address, about the form. */
function replyTo(submission: Submission): string | null {
  const isAddress = (answer: Answer) => typeof answer.value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer.value)
  const address = (submission.answers.find(answer => answer.role === 'email' && isAddress(answer)) ?? submission.answers.find(isAddress))?.value
  if (typeof address !== 'string') return null
  const title = items.value.find(item => item.value === formId.value)?.label ?? ''
  return `mailto:${encodeURIComponent(address)}?subject=${encodeURIComponent(`Re: ${title}`)}`
}

/** An answer as a person reads it: a choice by its label, a checkbox as yes or no. */
function shown(answer: Answer | undefined): string {
  if (!answer || answer.value === null) return ''
  if (typeof answer.value === 'boolean') return answer.value ? t('forms.submissions.yes') : t('forms.submissions.no')
  return answer.choice ?? String(answer.value)
}

/** A table cell's row (the admin's table, typed here as plugins' screens do without Nuxt UI's types). */
interface Cell { row: { original: Submission } }

const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const StatusBadge = resolveComponent('StatusBadge')
const unreadBadge = (submission: Submission) => submission.read ? null : h(StatusBadge, { tone: 'info', label: t('forms.submissions.new') })
const answerOf = (submission: Submission, key: string) => shown(submission.answers.find(answer => answer.key === key))
const consentOf = (submission: Submission) => submission.consent ? `${submission.consent.text} (${formatDate(submission.consent.at)})` : ''
/**
 * On a phone one column: new or not, when and where it was sent, and its first two answers; the whole submission
 * opens as a sheet. From `sm` up, a column each.
 */
const phoneSubmission = (submission: Submission) => h('div', { class: 'flex flex-col gap-1 whitespace-normal' }, [
  h('div', { class: 'flex flex-wrap items-center gap-x-2 text-xs text-muted' }, [unreadBadge(submission), h(RelativeTime, { value: submission.createdAt }), submission.pageTitle ?? null]),
  h('p', { class: 'break-words' }, fieldColumns.value.map(field => answerOf(submission, field.key)).filter(Boolean).slice(0, 2).join(' · '))
])
/** A column each from `sm` up. */
const wideColumns = computed(() => [
  { id: 'read', header: t('forms.submissions.status'), cell: ({ row }: Cell) => unreadBadge(row.original) ?? '' },
  { accessorKey: 'createdAt', header: t('forms.submissions.sent'), cell: ({ row }: Cell) => h(RelativeTime, { value: row.original.createdAt }) },
  { id: 'page', header: t('forms.submissions.sentFrom'), cell: ({ row }: Cell) => row.original.pageTitle ?? '' },
  ...fieldColumns.value.map(field => ({
    id: `field-${field.key}`,
    header: field.label,
    cell: ({ row }: Cell) => answerOf(row.original, field.key)
  })),
  ...(submissions.value.items.some(submission => submission.consent)
    ? [{
        id: 'consent',
        header: t('forms.submissions.consent'),
        cell: ({ row }: Cell) => consentOf(row.original)
      }]
    : [])
])
const columns = computed(() => [
  ...(usePhone().value ? [{ id: 'submission', header: t('forms.submissions.submission'), cell: ({ row }: Cell) => phoneSubmission(row.original) }] : wideColumns.value),
  {
    id: 'actions',
    header: '',
    cell: ({ row }: Cell) => h('div', { class: 'flex justify-end gap-1' }, [
      replyTo(row.original)
        ? h(UButton, { 'icon': 'i-lucide-reply', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.reply'), 'to': replyTo(row.original)!, 'external': true, 'onClick': (event: Event) => {
          event.stopPropagation()
          void (row.original.read || mark(row.original, true))
        } })
        : null,
      h(UButton, { 'icon': row.original.read ? 'i-lucide-mail' : 'i-lucide-mail-open', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': row.original.read ? t('forms.submissions.markUnread') : t('forms.submissions.markRead'), 'onClick': (event: Event) => {
        event.stopPropagation()
        void mark(row.original, !row.original.read)
      } }),
      can(DELETE)
        ? h(UButton, { 'icon': 'i-lucide-trash-2', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.delete.label'), 'onClick': (event: Event) => {
          event.stopPropagation()
          void remove(row.original)
        } })
        : null
    ])
  }
])

/** The open submission's facts: when and where it was sent, every answer under its label, and the consent. */
const facts = computed(() => selected.value
  ? [
      { key: 'status', label: t('forms.submissions.status') },
      { key: 'sent', label: t('forms.submissions.sent'), value: formatDate(selected.value.createdAt) },
      { key: 'page', label: t('forms.submissions.sentFrom'), value: selected.value.pageTitle },
      ...selected.value.answers.map(answer => ({ key: `answer-${answer.key}`, label: answer.label, value: shown(answer) })),
      { key: 'consent', label: t('forms.submissions.consent'), value: consentOf(selected.value) }
    ]
  : [])
/** What happened to the open submission, oldest first, in words. */
const history = computed(() => selected.value
  ? submissionHistory(selected.value).map(event => ({
      key: event.key,
      at: event.at,
      title: t(`forms.submissions.history.${event.key}`),
      ...(event.key === 'received' && selected.value!.pageTitle ? { detail: t('forms.submissions.history.from', { page: selected.value!.pageTitle }) } : {}),
      ...(event.key === 'read' ? { tone: 'success' as const } : {})
    }))
  : [])
const openedAt = computed(() => selected.value ? new Date(selected.value.createdAt).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' }) : '')
</script>

<template>
  <UDashboardPanel id="forms-submissions">
    <template #header>
      <UDashboardNavbar :title="t('forms.submissions.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="formId && submissions.total && can(DELETE)"
            :label="t('forms.submissions.deleteAll.label')"
            icon="i-lucide-trash-2"
            color="error"
            variant="outline"
            @click="removeAll"
          />
          <UButton
            v-if="formId && submissions.total && can(READ)"
            :label="t('forms.submissions.download')"
            icon="i-lucide-download"
            color="neutral"
            variant="outline"
            :to="`${API}/forms/${formId}/submissions.csv`"
            external
          />
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <USelect
          v-model="formId"
          :items="items"
          value-key="value"
          :placeholder="t('forms.submissions.chooseForm')"
          :aria-label="t('forms.submissions.form')"
          class="w-full sm:w-64"
        />
        <USwitch v-model="unreadOnly" :label="t('forms.submissions.unreadOnly')" />
      </UDashboardToolbar>
    </template>

    <template #body>
      <ListEmpty v-if="!items.length" icon="i-lucide-clipboard-list" :description="t('forms.submissions.noForms')" />
      <template v-else>
        <PageHeader :title="current?.deleted ? t('forms.submissions.deletedForm', { count: current.total }) : (current?.title || t('forms.submissions.untitled'))" :lead="lead" />
        <ListDetail v-model:open="open" :title="t('forms.submissions.detailTitle', { when: openedAt })">
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <template v-else>
            <UTable
              :data="submissions.items"
              :columns="columns"
              class="cursor-pointer"
              @select="(_e: Event, row: { original: Submission }) => select(row.original)"
            >
              <template #empty>
                <ListEmpty icon="i-lucide-inbox" :title="t('forms.submissions.empty')" />
              </template>
            </UTable>
            <ListPager v-model:page="page" :total="submissions.total" :per-page="submissions.perPage" />
          </template>
          <template #detail>
            <div v-if="selected" class="flex flex-col gap-6 text-sm" data-testid="forms-submission-detail">
              <KeyValue :items="facts">
                <template #status>
                  <StatusBadge :tone="selected.read ? 'neutral' : 'info'" :label="selected.read ? t('forms.submissions.read') : t('forms.submissions.new')" />
                </template>
              </KeyValue>
              <div class="flex flex-wrap gap-2">
                <UButton
                  v-if="replyTo(selected)"
                  :label="t('forms.submissions.reply')"
                  icon="i-lucide-reply"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  :to="replyTo(selected)!"
                  external
                />
                <UButton
                  :label="selected.read ? t('forms.submissions.markUnread') : t('forms.submissions.markRead')"
                  :icon="selected.read ? 'i-lucide-mail' : 'i-lucide-mail-open'"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  @click="mark(selected, !selected.read)"
                />
                <UButton
                  v-if="can(DELETE)"
                  :label="t('forms.submissions.delete.confirm')"
                  icon="i-lucide-trash-2"
                  color="error"
                  variant="outline"
                  size="sm"
                  @click="remove(selected)"
                />
              </div>
              <div class="flex flex-col gap-3">
                <SectionLabel as="h3">
                  {{ t('forms.submissions.history.title') }}
                </SectionLabel>
                <Timeline :items="history" />
              </div>
            </div>
          </template>
        </ListDetail>
      </template>
    </template>
  </UDashboardPanel>
</template>
