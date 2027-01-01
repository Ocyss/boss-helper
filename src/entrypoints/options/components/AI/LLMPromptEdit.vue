<script lang="ts" setup>
import type { TableColumn } from '@nuxt/ui'
import UBadge from '@nuxt/ui/components/Badge.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import UCheckbox from '@nuxt/ui/components/Checkbox.vue'
import UPopover from '@nuxt/ui/components/Popover.vue'
import { useResizeObserver, useSessionStorage } from '@vueuse/core'
import { computed, h, nextTick, reactive, ref, watch } from 'vue'

import JobCard from '@/components/JobCard.vue'
import { useConf } from '@/composables/conf'
import { parseFiltering, parseGreeting } from '@/composables/useApplying/utils'
import type { GreetingResult } from '@/composables/useApplying/utils'
import { useHelper } from '@/composables/useHelper'
import type { JobData } from '@/composables/useHelper'
import { useModel } from '@/composables/useModel'
import {
  createExamplePrompt,
  DEFAULT_PROMPT_ID,
  GREETING_JSON_TEMPLATE,
  usePrompts,
} from '@/composables/usePrompts'
import type { AiPromptKind } from '@/composables/usePrompts'
import { counter } from '@/message'
import type { Prompt } from '@/types/formData'
import { logger } from '@/utils/logger'

import GreetingImages from './GreetingImages.vue'

const PROMPT_TEST_JOBS_KEY = 'local:prompt-test-jobs'

const props = defineProps<{
  data: AiPromptKind
}>()

const toast = useToast()
const helper = useHelper()
const conf = useConf()
const model = useModel()
const prompts = usePrompts()

const aiConf = computed(() => conf.formData[props.data])
const presetList = computed(() => prompts.promptStore[props.data])
const presetItems = computed(() => presetList.value.map((p) => ({ label: p.name, value: p.id })))
const activePreset = computed(() => prompts.getPreset(props.data, aiConf.value.promptId))
const greetingPreset = computed(() =>
  props.data === 'aiGreeting' ? prompts.getGreetingPrompt(aiConf.value.promptId) : null,
)
const filteringPreset = computed(() =>
  props.data === 'aiFiltering' ? prompts.getFilteringPrompt(aiConf.value.promptId) : null,
)

const beforeImages = computed({
  get: () => greetingPreset.value?.beforeImages ?? [],
  set: (v: string[]) => {
    if (greetingPreset.value) greetingPreset.value.beforeImages = v
  },
})
const afterImages = computed({
  get: () => greetingPreset.value?.afterImages ?? [],
  set: (v: string[]) => {
    if (greetingPreset.value) greetingPreset.value.afterImages = v
  },
})

const hasModels = computed(() => model.modelMap.value.size > 0)
const modelInvalid = computed(
  () => Boolean(aiConf.value.model) && !model.resolveModel(aiConf.value.model),
)

const role = ['system', 'user', 'assistant']

function toggleGreetingJson(value: boolean) {
  if (!greetingPreset.value) return
  const warning = value
    ? '启用 JSON 模式后，必须调整 prompt，让 AI 按下方 TypeScript 模板输出 JSON 对象'
    : '关闭 JSON 模式后，必须调整 prompt，让 AI 只输出纯文本招呼语，避免将 JSON 内容直接发送给 HR'
  if (window.confirm(warning)) greetingPreset.value.json = value
}

function inputExample(json = false) {
  activePreset.value.prompt = createExamplePrompt(props.data, json)
}

function removeMessage(item: Prompt[number]) {
  activePreset.value.prompt = activePreset.value.prompt.filter((v) => v !== item)
}

function addMessage() {
  activePreset.value.prompt.push({ role: 'user', content: '' })
}

// --- Prompt preset CRUD ---
function createPromptPreset() {
  const name = window.prompt('新 Prompt 预设名称')?.trim()
  if (!name) return
  const created = prompts.createPreset(props.data, name)
  aiConf.value.promptId = created.id
}

function duplicatePromptPreset() {
  const cloned = prompts.duplicatePreset(props.data, activePreset.value.id)
  aiConf.value.promptId = cloned.id
}

function renamePromptPreset() {
  const name = window.prompt('重命名 Prompt 预设', activePreset.value.name)?.trim()
  if (!name) return
  prompts.renamePreset(props.data, activePreset.value.id, name)
}

function deletePromptPreset() {
  const target = activePreset.value
  if (target.id === DEFAULT_PROMPT_ID || presetList.value.length <= 1) return
  if (!window.confirm(`确定删除 Prompt 预设“${target.name}”？`)) return
  if (prompts.deletePreset(props.data, target.id)) {
    aiConf.value.promptId = DEFAULT_PROMPT_ID
  }
}

// --- Prompt test slideover ---
const testDialog = ref(false)

interface TestData {
  key: string
  job: JobData
  loading: boolean
}
interface TestContent {
  time: string
  reasoning_content?: string | null
  content?: string
  error?: string
  greeting?: GreetingResult
}

const testData = reactive<Array<TestData>>([])
const testExpanded = ref<Record<string, boolean>>({})
const testDataContent = useSessionStorage<Record<string, TestContent[]>>(
  `prompt-test-results:${props.data}`,
  {},
)
const rowSelection = useSessionStorage<Record<string, boolean>>(
  `prompt-test-selection:${props.data}`,
  {},
)

function clearTestResults() {
  for (const key of Object.keys(testDataContent.value)) {
    delete testDataContent.value[key]
  }
  testExpanded.value = {}
}

function removeTestResult(jobKey: string, result: TestContent) {
  const results = testDataContent.value[jobKey]
  if (!results) return
  const index = results.indexOf(result)
  if (index < 0) return
  results.splice(index, 1)
  if (!results.length) delete testDataContent.value[jobKey]
}

const testModelRef = useTemplateRef('testModel')

const testTableColumns: TableColumn<TestData>[] = [
  {
    id: 'select',
    header: ({ table }) =>
      h(UCheckbox, {
        modelValue: table.getIsSomeRowsSelected() ? 'indeterminate' : table.getIsAllRowsSelected(),
        'onUpdate:modelValue': (value: unknown) => table.toggleAllRowsSelected(!!value),
        ariaLabel: 'Select all',
      }),
    cell: ({ row }) =>
      h(UCheckbox, {
        modelValue: row.getIsSelected(),
        'onUpdate:modelValue': (value: unknown) => row.toggleSelected(!!value),
        ariaLabel: 'Select row',
      }),
    enableSorting: false,
    enableHiding: false,
  },
  {
    id: 'expand',
    header: '',
    cell: ({ row }) =>
      h(UButton, {
        color: 'neutral',
        variant: 'ghost',
        icon: 'i-lucide-chevron-down',
        square: true,
        size: 'xs',
        'aria-label': 'Expand',
        ui: {
          leadingIcon: [
            'transition-transform',
            row.getIsExpanded() ? 'duration-200 rotate-180' : '',
          ],
        },
        onClick: (event: MouseEvent) => {
          event.stopPropagation()
          row.toggleExpanded()
        },
      }),
  },
  {
    id: 'jobName',
    header: '岗位名',
    accessorFn: (row) => row.job.jobName,
    cell: ({ row }) =>
      h(
        UPopover,
        {
          mode: 'hover',
          portal: testModelRef.value?.parentElement ?? false,
        },
        {
          default: () =>
            h('div', { class: 'flex items-center gap-1' }, [
              row.original.loading
                ? h(UBadge, {
                    trailingIcon: 'i-line-md-loading-twotone-loop',
                    variant: 'soft',
                    color: 'neutral',
                  })
                : null,
              h('span', row.original.job.jobName),
            ]),
          content: () =>
            h(JobCard, {
              job: row.original.job,
              hover: false,
              style: 'width: 300px',
            }),
        },
      ),
  },
  {
    id: 'jobDescription',
    header: '内容',
    accessorFn: (row) => row.job.jobDescription,
    cell: ({ row }) =>
      h(
        'div',
        {
          class: 'truncate',
          title: row.original.job.jobDescription,
        },
        row.original.job.jobDescription,
      ),
  },
]

const testJobLoading = ref(false)
const testJobStop = ref(true)

watch(testDialog, async (open) => {
  if (!open) return
  testData.splice(0, testData.length)
  const jobs = await counter.storageGet<JobData[]>(PROMPT_TEST_JOBS_KEY, [])
  for (const job of jobs ?? []) {
    testData.push({ key: job.key, job, loading: false })
    if (!testDataContent.value[job.key]) {
      testDataContent.value[job.key] = []
    }
  }
  if (!testData.length) {
    toast.add({
      title: '暂无已保存的岗位数据，请先在 Boss 页面筛选栏点击「存储岗位数据」',
      color: 'warning',
    })
  }
})

async function testJob() {
  if (!testJobStop.value) {
    testJobStop.value = true
    return
  }
  const selectedModel = aiConf.value.model
  if (!selectedModel || !model.resolveModel(selectedModel)) {
    toast.add({
      title: '请先在提示词编辑区选择有效模型',
      color: 'warning',
    })
    return
  }
  testJobLoading.value = true
  testJobStop.value = false
  const isGreetingJson = props.data === 'aiGreeting' && greetingPreset.value?.json === true
  try {
    if (
      !helper.chatModel.createAgent(
        selectedModel,
        activePreset.value.prompt,
        props.data === 'aiFiltering' ? 'filtering' : 'greetings',
        {
          json: props.data === 'aiFiltering' || isGreetingJson,
        },
      )
    ) {
      throw new Error('AI模型未配置, 初始化失败')
    }
    const targets = testData.filter((item) => rowSelection.value[item.key])
    if (!targets.length) {
      toast.add({
        title: '请先勾选要测试的岗位',
        color: 'warning',
      })
      return
    }
    const handle = async (item: TestData) => {
      if (testJobStop.value) return
      item.loading = true
      testExpanded.value = { ...testExpanded.value, [item.key]: true }
      const result = reactive<TestContent>({
        time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      })
      ;(testDataContent.value[item.key] ??= []).push(result)

      try {
        const content = await helper.chatModel
          .chat(
            props.data === 'aiFiltering' ? 'filtering' : 'greetings',
            {
              jobData: item.job,
              rawData: null,
              state: {},
            },
            {
              disableMessages: true,
            },
          )
          .then((r) => Promise.all([r.text, r.finalStep.then((x) => x.reasoningText)]))
        if (props.data === 'aiFiltering' && content[0]) {
          const { message } = parseFiltering(content[0])
          content[0] = message ?? content[0]
        }
        result.reasoning_content = content[1]
        if (isGreetingJson) {
          result.greeting = parseGreeting(content[0])
          content[0] = ''
        }
        result.content = content[0]
        if (!result.greeting && !result.content?.trim() && !result.reasoning_content?.trim()) {
          result.error = '请求已完成，但模型未返回文本内容，请检查模型配置或提供商响应。'
        }
      } catch (err) {
        const errMsg = errorHandle(err)
        result.error = errMsg
        logger.error('TestJobError', err)
        toast.add({ title: errMsg, color: 'error' })
      } finally {
        item.loading = false
      }
    }

    for (let i = 0; i < targets.length; i += 4) {
      const batch = targets.slice(i, i + 4)
      await Promise.all(batch.map(handle))
    }
  } catch (err: any) {
    logger.error('TestJobError', err)
    toast.add({ title: err.message, color: 'error' })
  } finally {
    testJobLoading.value = false
    testJobStop.value = true
  }
}

const messageList = ref<HTMLElement>()
const messageInputs = ref<Array<{ autoResize: () => void }>>([])
let lastMessageWidth = 0
useResizeObserver(messageList, ([entry]) => {
  const width = entry?.contentRect.width ?? 0
  if (width === lastMessageWidth) return
  lastMessageWidth = width
  if (width > 0) {
    void nextTick(() => {
      for (const input of messageInputs.value) input.autoResize()
    })
  }
})
</script>

<template>
  <section class="flex min-w-0 flex-col gap-4">
    <!-- Prompt 预设选择器 & 模型选择器 -->
    <div
      class="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-default bg-elevated/40 p-3"
    >
      <UFormField label="Prompt 预设（跟随当前配置预设/账号自动切换）" class="min-w-60 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <USelect
            v-model="aiConf.promptId"
            :items="presetItems"
            value-key="value"
            label-key="label"
            class="min-w-44 flex-1"
          />
          <UFieldGroup size="sm">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-plus"
              title="新建 Prompt 预设"
              @click="createPromptPreset"
            >
              新建
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-copy"
              title="复制当前 Prompt 预设"
              @click="duplicatePromptPreset"
            >
              复制
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-pencil"
              title="重命名当前 Prompt 预设"
              @click="renamePromptPreset"
            />
            <UButton
              color="error"
              variant="outline"
              icon="i-lucide-trash-2"
              title="删除当前 Prompt 预设"
              :disabled="activePreset.id === DEFAULT_PROMPT_ID || presetList.length <= 1"
              @click="deletePromptPreset"
            />
          </UFieldGroup>
        </div>
      </UFormField>

      <UFormField label="使用模型（供应商/模型）" class="min-w-64">
        <USelectMenu
          v-model="aiConf.model"
          :items="model.modelGroups.value"
          value-key="value"
          label-key="label"
          placeholder="选择 供应商/模型"
          class="w-full"
          :ui="{ content: 'min-w-fit' }"
        />
      </UFormField>
    </div>

    <UAlert
      v-if="!hasModels"
      title="尚未配置模型"
      description="请先在「AI 供应商」中创建供应商与模型，再回到这里选择 供应商/模型。"
      color="info"
      variant="soft"
    />
    <UAlert
      v-else-if="modelInvalid"
      :title="`当前选择的模型「${aiConf.model}」不存在`"
      description="该模型可能已被删除或更名，请重新选择一个可用模型。"
      color="warning"
      variant="soft"
    />

    <!-- 与 Prompt 强耦合的参数 -->
    <div v-if="filteringPreset">
      <UFormField label="过滤分数（随 Prompt 预设保存）">
        <UInputNumber
          v-model="filteringPreset.score"
          :min="-100"
          :max="100"
          size="sm"
          placeholder="请输入分数"
        />
      </UFormField>
    </div>

    <template v-if="greetingPreset">
      <UFormField label="JSON 模式（随 Prompt 预设保存）">
        <USwitch
          :model-value="Boolean(greetingPreset.json)"
          @update:model-value="toggleGreetingJson"
        />
      </UFormField>
      <GreetingImages
        v-if="greetingPreset.json"
        v-model:before="beforeImages"
        v-model:after="afterImages"
      />
      <pre
        v-if="greetingPreset.json"
        class="overflow-x-auto rounded-lg bg-elevated p-4 text-xs whitespace-pre-wrap"
        >{{ GREETING_JSON_TEMPLATE }}</pre>
    </template>

    <!-- 消息列表编辑器 -->
    <div class="w-full flex flex-wrap items-center justify-between gap-3">
      <div class="flex gap-2">
        <span class="self-center text-sm text-muted">按顺序发送以下消息</span>
        <UButton color="primary" size="sm" @click="addMessage"> 添加消息 </UButton>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton color="info" size="sm" @click="inputExample()"> 填入纯文本示例值 </UButton>
        <UButton
          v-if="data === 'aiGreeting'"
          color="info"
          variant="soft"
          size="sm"
          @click="inputExample(true)"
        >
          填入 JSON 示例值
        </UButton>
      </div>
    </div>

    <p class="text-sm text-muted">
      编辑内容不会自动保存；点击页面底部「保存配置与模型」后生效。测试会向所选供应商发送岗位内容，可能产生费用。
    </p>

    <div ref="messageList" class="demo-dynamic space-y-4">
      <div
        v-for="(item, index) in activePreset.prompt"
        :key="`${activePreset.id}-${index}`"
        class="flex items-start gap-2"
      >
        <div class="flex w-27.5 flex-col gap-3">
          <USelect v-model="item.role" :items="role" :content="{ side: 'right' }" />
          <UButton
            color="error"
            variant="outline"
            class="w-full"
            @click.prevent="removeMessage(item)"
          >
            删除
          </UButton>
        </div>
        <UTextarea
          ref="messageInputs"
          v-model="item.content"
          autoresize
          :rows="2"
          :maxrows="16"
          class="min-w-0 flex-1"
        />
      </div>
    </div>

    <div class="flex flex-wrap justify-end gap-2 border-t border-default pt-4">
      <UButton color="neutral" variant="soft" @click="testDialog = true"> 测试 </UButton>
    </div>
  </section>

  <USlideover
    v-model:open="testDialog"
    title="Prompt 测试"
    :ui="{ content: 'w-full sm:max-w-5xl' }"
  >
    <template #body>
      <div class="mb-4" ref="testModel">
        <UAlert
          color="info"
          variant="soft"
          description="表格展示已在 Boss 页面保存的岗位数据，勾选后点击「开始测试」。若没有数据，请先在 Boss 页面筛选栏点击「存储岗位数据」。"
        />
      </div>
      <div class="overflow-auto">
        <UTable
          v-model:expanded="testExpanded"
          v-model:row-selection="rowSelection"
          :data="testData"
          :get-row-id="(row: TestData) => row.key"
          :columns="testTableColumns"
          :ui="{
            base: 'table-fixed w-full',
            th: 'first:w-10 nth-2:w-10 nth-3:w-1/3',
            tr: 'data-[expanded=true]:bg-elevated/40',
          }"
        >
          <template #expanded="{ row }">
            <div class="min-w-0 p-4 whitespace-normal">
              <p v-if="!testDataContent[row.original.key]?.length" class="text-sm text-muted">
                暂无测试结果，勾选岗位后点击「开始测试」。
              </p>
              <div class="space-y-4">
                <div
                  v-for="(item, index) in (testDataContent[row.original.key] ?? []).slice(-3)"
                  :key="`${row.original.key}-${item.time}-${index}`"
                  class="space-y-3 rounded-lg border border-default p-4"
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="text-xs text-muted">{{ item.time }}</div>
                    <UButton
                      color="error"
                      variant="ghost"
                      icon="i-lucide-x"
                      size="xs"
                      square
                      aria-label="移除此测试结果"
                      title="移除此测试结果"
                      :disabled="row.original.loading"
                      @click="removeTestResult(row.original.key, item)"
                    />
                  </div>

                  <div
                    v-if="item.reasoning_content"
                    class="whitespace-pre-wrap wrap-anywhere text-sm text-muted"
                    :title="item.reasoning_content"
                  >
                    {{ item.reasoning_content }}
                  </div>
                  <UAlert
                    v-if="item.error"
                    color="error"
                    variant="soft"
                    :description="item.error"
                  />
                  <div v-if="item.greeting" class="space-y-4">
                    <div class="rounded-lg bg-elevated p-4">
                      <p class="mb-2 text-xs font-medium text-muted">待发送招呼语</p>
                      <p class="whitespace-pre-wrap wrap-anywhere text-sm">
                        {{ item.greeting.greeting }}
                      </p>
                    </div>
                    <div v-if="item.greeting.reason">
                      <p class="mb-1 text-xs font-medium text-muted">分析原因</p>
                      <p class="whitespace-pre-wrap wrap-anywhere text-sm">
                        {{ item.greeting.reason }}
                      </p>
                    </div>
                    <div v-if="item.greeting.abilities?.length" class="flex flex-wrap gap-2">
                      <UBadge
                        v-for="(ability, abilityIndex) in item.greeting.abilities"
                        :key="abilityIndex"
                        variant="soft"
                      >
                        {{ ability }}
                      </UBadge>
                    </div>
                  </div>
                  <div v-if="item.content" class="whitespace-pre-wrap wrap-anywhere text-sm">
                    {{ item.content }}
                  </div>
                  <p
                    v-if="
                      row.original.loading &&
                      index === Math.min(testDataContent[row.original.key]?.length ?? 0, 3) - 1
                    "
                    class="text-sm text-muted"
                    role="status"
                  >
                    正在生成，请稍候…
                  </p>
                </div>
              </div>
            </div>
          </template>
        </UTable>
      </div>
    </template>
    <template #footer="{ close }">
      <div class="flex w-full items-center justify-between gap-2">
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-trash-2"
          :disabled="!Object.values(testDataContent).some((results) => results.length)"
          @click="clearTestResults"
        >
          清空结果
        </UButton>
        <div class="flex gap-2">
          <UButton color="neutral" variant="outline" @click="close"> 取消 </UButton>
          <UButton color="primary" @click="testJob">
            {{ testJobStop ? '开始测试' : '停止测试' }}
          </UButton>
        </div>
      </div>
    </template>
  </USlideover>
</template>
