<script lang="ts" setup>
import { computed, ref } from 'vue'

import { useConf } from '@/composables/conf'
import { useHelper } from '@/composables/useHelper'

import LLMPromptEdit from './AI/LLMPromptEdit.vue'

const conf = useConf()
const helper = useHelper()
const active = ref('aiGreeting')
const running = computed(() => helper.workflow?.status.value === 'running')
const items = [
  { label: '招呼语', value: 'aiGreeting', slot: 'greeting' as const },
  { label: '筛选', value: 'aiFiltering', slot: 'filtering' as const },
]

function toggle(data: 'aiGreeting' | 'aiFiltering', enabled: boolean) {
  conf.formData[data].enable = enabled
}
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-4"
    data-help="AI 配置：支持创建多套 Prompt 预设并与当前配置预设/账号绑定，切换账号或配置预设时自动切换对应 Prompt。"
  >
    <p class="text-sm text-muted">
      先在「AI 供应商」中配置供应商与模型，再分别设置招呼语和岗位筛选。提示词支持变量渲染，详见
      <ULink
        to="https://github.com/ocyss/boss-helper/blob/main/TEMPLATE_VARIABLES.md"
        target="_blank"
      >
        模板变量表 </ULink
      >。
    </p>
    <UTabs v-model="active" :items="items" :unmount-on-hide="false" class="w-full">
      <template #greeting>
        <div class="flex flex-col gap-4 pt-4">
          <USwitch
            :model-value="conf.formData.aiGreeting.enable"
            :disabled="running"
            label="启用 AI 招呼语"
            @update:model-value="toggle('aiGreeting', $event)"
          />
          <LLMPromptEdit data="aiGreeting" />
        </div>
      </template>
      <template #filtering>
        <div class="flex flex-col gap-4 pt-4">
          <USwitch
            :model-value="conf.formData.aiFiltering.enable"
            :disabled="running"
            label="启用 AI 岗位筛选"
            @update:model-value="toggle('aiFiltering', $event)"
          />
          <LLMPromptEdit data="aiFiltering" />
        </div>
      </template>
    </UTabs>
  </div>
</template>
