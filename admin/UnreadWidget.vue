<script setup lang="ts">
/**
 * New form submissions on the dashboard (decision 0012 point 22): those nobody opened yet, the same count as the
 * sidebar's badge, and the way to the inbox. It was core's dashboard count before forms became a module.
 */
const { t } = useI18n()

const { data, status, error, refresh } = await useFetch<{ count: number }>('/api/packages/forms/unread-count', { default: () => ({ count: 0 }) })
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 text-sm" data-testid="forms-unread-widget">
    <ListError v-if="error" :error="error" @retry="refresh()" />
    <USkeleton v-else-if="status === 'pending'" class="h-12 w-full" />
    <template v-else>
      <p v-if="data.count > 0" class="flex items-baseline gap-2">
        <span class="text-3xl font-semibold text-highlighted tabular-nums">{{ data.count }}</span>
        <span class="text-muted">{{ t('forms.widgets.unreadCount', data.count) }}</span>
      </p>
      <p v-else class="text-muted">
        {{ t('forms.widgets.unreadEmpty') }}
      </p>
    </template>
    <div class="mt-auto">
      <UButton
        size="sm"
        color="primary"
        variant="link"
        trailing-icon="i-lucide-arrow-right"
        class="px-0"
        to="/modules/forms/submissions"
        :label="t('forms.widgets.unreadOpen')"
      />
    </div>
  </div>
</template>
