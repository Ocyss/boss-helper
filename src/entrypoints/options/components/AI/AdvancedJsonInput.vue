<script lang="ts" setup>
import { computed } from 'vue'

import type { ModelAdvanced } from '@/composables/useModel'
import { hasAdvancedConfig, mergeModelAdvanced, parseAdvancedJson } from '@/composables/useModel'

const props = withDefaults(
  defineProps<{
    label?: string
    description?: string
    inherited?: ModelAdvanced
  }>(),
  {
    label: '高级配置（可选）',
    description:
      '支持 headers、body、timeout（毫秒，默认 60000）。headers 与 body 会深度合并，数组整体替换。',
  },
)

const rawJson = defineModel<string>({ required: true })

const parsed = computed(() => parseAdvancedJson(rawJson.value))
const error = computed(() => parsed.value.error ?? false)

const effectivePreview = computed(() => {
  if (!hasAdvancedConfig(props.inherited) || parsed.value.error) return ''
  const merged = mergeModelAdvanced(props.inherited, parsed.value.value)
  return hasAdvancedConfig(merged) ? JSON.stringify(merged, null, 2) : ''
})

function validate(): { ok: true; value?: ModelAdvanced } | { ok: false; error: string } {
  if (parsed.value.error) return { ok: false, error: parsed.value.error }
  return { ok: true, value: parsed.value.value }
}

defineExpose({ validate, error })
</script>

<template>
  <div class="space-y-3">
    <UFormField :label="label" :description="description" :error="error" orientation="vertical">
      <UTextarea
        v-model="rawJson"
        :rows="4"
        :maxrows="12"
        autoresize
        spellcheck="false"
        placeholder="{}"
        class="w-full"
        :ui="{ base: 'font-mono text-xs' }"
      />
      <p class="mt-1.5 text-xs text-muted">
        示例：{"timeout":120000,"headers":{"X-Custom-Header":"value"},"body":{"temperature":0.7}}
      </p>
    </UFormField>

    <div v-if="effectivePreview" class="rounded-lg border border-default bg-elevated/60 p-3">
      <p class="mb-1.5 text-xs font-medium text-muted">最终生效配置（继承供应商并深度合并）</p>
      <pre class="overflow-x-auto font-mono text-xs whitespace-pre-wrap">{{
        effectivePreview
      }}</pre>
    </div>
  </div>
</template>
