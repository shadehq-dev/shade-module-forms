<script setup lang="ts">
import '../shared/actions'
import type { Answer, Submission, SubmissionForm } from '../shared/schema'

/**
 * The forms plugin's inbox, at /plugins/forms/submissions: what visitors sent through the forms. Pick a form, read its
 * submissions (newest first, one column per field), download them as CSV, or delete one when someone asks. New
 * submissions are marked, can be shown alone, marked read or unread, and answered by email (the answer with purpose
 * `email`, else the first that is an address). The selector lists every form, and deleted forms that still have
 * submissions: those can be read, downloaded and deleted all at once.
 */
const READ = 'forms.submissions.read'
const DELETE = 'forms.submissions.delete'
const API = '/api/plugins/forms'

const { t } = useI18n()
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
    await refresh()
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

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const RelativeTime = resolveComponent('RelativeTime')
const unreadBadge = (submission: Submission) => submission.read ? null : h(UBadge, { variant: 'subtle', color: 'primary' }, () => t('forms.submissions.new'))
const answerOf = (submission: Submission, key: string) => shown(submission.answers.find(answer => answer.key === key))
const consentOf = (submission: Submission) => submission.consent ? `${submission.consent.text} (${formatDate(submission.consent.at)})` : ''
/**
 * On a phone one column holds the whole submission (there is no details view to hide answers in): new or not, when
 * and where it was sent, every answer under its label and the consent. From `sm` up, a column each.
 */
const phoneSubmission = (submission: Submission) => h('div', { class: 'flex flex-col gap-1 whitespace-normal' }, [
  h('div', { class: 'flex flex-wrap items-center gap-x-2 text-xs text-muted' }, [unreadBadge(submission), h(RelativeTime, { value: submission.createdAt }), submission.pageTitle ?? null]),
  h('dl', { class: 'grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5' }, fieldColumns.value.filter(field => answerOf(submission, field.key)).flatMap(field => [
    h('dt', { class: 'text-muted' }, field.label),
    h('dd', { class: 'break-words' }, answerOf(submission, field.key))
  ])),
  submission.consent ? h('p', { class: 'text-xs text-muted' }, consentOf(submission)) : null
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
        ? h(UButton, { 'icon': 'i-lucide-reply', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.reply'), 'to': replyTo(row.original)!, 'external': true, 'onClick': () => void (row.original.read || mark(row.original, true)) })
        : null,
      h(UButton, { 'icon': row.original.read ? 'i-lucide-mail' : 'i-lucide-mail-open', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': row.original.read ? t('forms.submissions.markUnread') : t('forms.submissions.markRead'), 'onClick': () => mark(row.original, !row.original.read) }),
      can(DELETE)
        ? h(UButton, { 'icon': 'i-lucide-trash-2', 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': t('forms.submissions.delete.label'), 'onClick': () => remove(row.original) })
        : null
    ])
  }
])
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
      <ListError v-else-if="error" :error="error" @retry="refresh()" />
      <template v-else>
        <UTable :data="submissions.items" :columns="columns">
          <template #empty>
            <ListEmpty icon="i-lucide-inbox" :title="t('forms.submissions.empty')" />
          </template>
        </UTable>
        <ListPager v-model:page="page" :total="submissions.total" :per-page="submissions.perPage" />
      </template>
    </template>
  </UDashboardPanel>
</template>
