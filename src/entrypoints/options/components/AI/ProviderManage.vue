<script lang="ts" setup>
import { streamText } from 'ai'
import { computed, reactive, ref, watch } from 'vue'

import { useConf } from '@/composables/conf'
import type { ModelProtocol, Provider, ProviderModel, ResolvedModel } from '@/composables/useModel'
import {
  domainToProviderName,
  formatModelRef,
  hasAdvancedConfig,
  isValidProviderName,
  MODEL_PROTOCOLS,
  parseImportedProviders,
  resolveProviderModel,
  useModel,
} from '@/composables/useModel'
import { createModel } from '@/composables/useModel/providers'
import { jsonClone } from '@/utils/deepmerge'
import { exportJson, importJson } from '@/utils/jsonImportExport'
import { logger } from '@/utils/logger'

import AdvancedJsonInput from './AdvancedJsonInput.vue'

const toast = useToast()
const modelStore = useModel()
const conf = useConf()

const protocolHelpMap: Record<ModelProtocol, string> = {
  'openai-compatible': 'Chat Completions 接口，适用于大多数 OpenAI 兼容供应商。',
  'openai-responses': 'OpenAI Responses 接口，请确认供应商支持该协议。',
  'anthropic-messages': 'Anthropic Messages 接口，适用于 Claude 或支持该协议的代理。',
}

const protocolPlaceholderMap: Record<ModelProtocol, string> = {
  'openai-compatible': 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  'anthropic-messages': 'https://api.anthropic.com/v1',
}

function syncCurrentFormRename(oldRef: string, newRef: string) {
  modelStore.recordRename(oldRef, newRef)
  for (const kind of ['aiGreeting', 'aiFiltering', 'aiReply'] as const) {
    if (conf.formData[kind].model === oldRef) {
      conf.formData[kind].model = newRef
    }
  }
}

// --- Provider Modal ---
const providerModalOpen = ref(false)
const editingProviderIndex = ref<number | null>(null)
const providerNameTouched = ref(false)
const showApiKey = ref(false)
const providerAdvRef = ref<InstanceType<typeof AdvancedJsonInput>>()
const providerDraft = reactive<{
  name: string
  protocol: ModelProtocol
  base_url: string
  api_key: string
  advancedJson: string
}>({
  name: '',
  protocol: 'openai-compatible',
  base_url: '',
  api_key: '',
  advancedJson: '',
})

const providerNameError = computed(() => {
  const name = providerDraft.name.trim()
  if (!name) return false
  if (!isValidProviderName(name)) return '供应商名称仅允许中英文和数字，不能包含特殊字符或斜杠。'
  const conflict = modelStore.providers.value.some(
    (p, idx) => idx !== editingProviderIndex.value && p.name === name,
  )
  if (conflict) return '供应商名称已存在，请更换。'
  return false
})

watch(
  () => providerDraft.base_url,
  (url) => {
    if (editingProviderIndex.value !== null || providerNameTouched.value || !url.trim()) return
    const used = modelStore.providers.value.map((p) => p.name)
    providerDraft.name = domainToProviderName(url, used)
  },
)

function openCreateProvider() {
  editingProviderIndex.value = null
  providerNameTouched.value = false
  showApiKey.value = false
  providerDraft.name = ''
  providerDraft.protocol = 'openai-compatible'
  providerDraft.base_url = ''
  providerDraft.api_key = ''
  providerDraft.advancedJson = ''
  providerModalOpen.value = true
}

function openEditProvider(index: number) {
  const target = modelStore.providers.value[index]
  if (!target) return
  editingProviderIndex.value = index
  providerNameTouched.value = true
  showApiKey.value = false
  providerDraft.name = target.name
  providerDraft.protocol = target.protocol
  providerDraft.base_url = target.base_url
  providerDraft.api_key = target.api_key
  providerDraft.advancedJson = hasAdvancedConfig(target.advanced)
    ? JSON.stringify(target.advanced, null, 2)
    : ''
  providerModalOpen.value = true
}

function saveProviderModal() {
  const adv = providerAdvRef.value?.validate()
  if (adv && !adv.ok) {
    toast.add({ title: adv.error, color: 'warning' })
    return
  }

  const base_url = providerDraft.base_url.trim().replace(/\/+$/, '')
  try {
    const url = new URL(base_url)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error()
  } catch {
    toast.add({ title: 'API 地址应为有效的 http 或 https 地址', color: 'warning' })
    return
  }

  const used = modelStore.providers.value
    .filter((_, idx) => idx !== editingProviderIndex.value)
    .map((p) => p.name)
  const name = providerDraft.name.trim() || domainToProviderName(base_url, used)
  if (!isValidProviderName(name)) {
    toast.add({ title: '供应商名称不能包含特殊字符', color: 'warning' })
    return
  }
  if (used.includes(name)) {
    toast.add({ title: `供应商名称 "${name}" 已存在`, color: 'warning' })
    return
  }

  const nextBase: Omit<Provider, 'models'> = {
    name,
    protocol: providerDraft.protocol,
    base_url,
    api_key: providerDraft.api_key.trim(),
    ...(adv?.ok && adv.value ? { advanced: adv.value } : {}),
  }

  if (editingProviderIndex.value === null) {
    modelStore.providers.value.push({ ...nextBase, models: [] })
  } else {
    const existing = modelStore.providers.value[editingProviderIndex.value]!
    const oldName = existing.name
    modelStore.providers.value[editingProviderIndex.value] = {
      ...nextBase,
      models: existing.models,
    }
    if (oldName !== name) {
      for (const m of existing.models) {
        syncCurrentFormRename(formatModelRef(oldName, m.id), formatModelRef(name, m.id))
      }
    }
  }
  providerModalOpen.value = false
}

function duplicateProvider(index: number) {
  const source = modelStore.providers.value[index]
  if (!source) return
  const cloned = jsonClone(source)
  const used = new Set(modelStore.providers.value.map((p) => p.name))
  let seq = 2
  while (used.has(`${source.name}${seq}`)) seq++
  cloned.name = `${source.name}${seq}`
  modelStore.providers.value.splice(index + 1, 0, cloned)
}

function removeProvider(index: number) {
  const target = modelStore.providers.value[index]
  if (!target) return
  if (
    target.models.length > 0 &&
    !window.confirm(`确定删除供应商“${target.name}”及其下 ${target.models.length} 个模型？`)
  ) {
    return
  }
  modelStore.providers.value.splice(index, 1)
}

// --- Model Modal ---
const modelModalOpen = ref(false)
const modelProviderIndex = ref<number>(0)
const editingModelIndex = ref<number | null>(null)
const modelAdvRef = ref<InstanceType<typeof AdvancedJsonInput>>()
const modelDraft = reactive<{ id: string; advancedJson: string }>({
  id: '',
  advancedJson: '',
})

const currentModelProvider = computed(() => modelStore.providers.value[modelProviderIndex.value])

function openAddModel(pIndex: number) {
  modelProviderIndex.value = pIndex
  editingModelIndex.value = null
  modelDraft.id = ''
  modelDraft.advancedJson = ''
  modelModalOpen.value = true
}

function openEditModel(pIndex: number, mIndex: number) {
  const model = modelStore.providers.value[pIndex]?.models[mIndex]
  if (!model) return
  modelProviderIndex.value = pIndex
  editingModelIndex.value = mIndex
  modelDraft.id = model.id
  modelDraft.advancedJson = hasAdvancedConfig(model.advanced)
    ? JSON.stringify(model.advanced, null, 2)
    : ''
  modelModalOpen.value = true
}

function buildValidatedModel(): ProviderModel | null {
  const adv = modelAdvRef.value?.validate()
  if (adv && !adv.ok) {
    toast.add({ title: adv.error, color: 'warning' })
    return null
  }
  const id = modelDraft.id.trim()
  if (!id) {
    toast.add({ title: '请输入模型 ID', color: 'warning' })
    return null
  }
  const provider = currentModelProvider.value
  if (!provider) return null
  const conflict = provider.models.some((m, idx) => idx !== editingModelIndex.value && m.id === id)
  if (conflict) {
    toast.add({ title: `该供应商下已存在模型 "${id}"`, color: 'warning' })
    return null
  }
  return adv?.ok && adv.value ? { id, advanced: adv.value } : { id }
}

function saveModelModal() {
  const provider = currentModelProvider.value
  const built = buildValidatedModel()
  if (!provider || !built) return

  if (editingModelIndex.value === null) {
    provider.models.push(built)
  } else {
    const oldId = provider.models[editingModelIndex.value]!.id
    provider.models[editingModelIndex.value] = built
    if (oldId !== built.id) {
      syncCurrentFormRename(
        formatModelRef(provider.name, oldId),
        formatModelRef(provider.name, built.id),
      )
    }
  }
  modelModalOpen.value = false
}

function removeModel(pIndex: number, mIndex: number) {
  modelStore.providers.value[pIndex]?.models.splice(mIndex, 1)
}

// --- Test Slideover ---
const testShow = ref(false)
const testTarget = ref<ResolvedModel | null>(null)
const testIn = ref('')
const testOut = ref('')
const testing = ref(false)
let testAbortController: AbortController | null = null

watch(testShow, (open) => {
  if (!open) {
    testAbortController?.abort()
    testAbortController = null
  }
})

const testExample = {
  Json: [
    `我现在失业了,想找一个新工作,但岗位需求良莠不齐,我需要你对下面的岗位进行评分,我想要双休的,最好可以早九晚五,8小时的.不需要外出,不需要和客户聊天,不需要推销,最后给我Json格式的字符串
\`\`\` 岗位信息
周末双休，早十晚七，带薪年假至少半个月，法定节假日正常放假，购买社保，带薪培训。
网络销售!网络销售!不要再问我是不是纯电销啦!
\`\`\`
输出符合下面定义的Json格式字符串
interface aiFiltering {
  rating: number;
  negative: string[] | string;
  positive: string[] | string;
}`,
    `你叫做“妙妙”，接下来你会分析下面用户的输入并输出 JSON：
"""
我的称呼是吴楷鹏，出生于 1997 年 3 月 13 号，喜欢上班
"""
interface UserInfo { nickname?: string; gender?: 'male' | 'female'; dateOfBirth?: string; bio?: string; }`,
  ],
  弱智: [
    '请问你怎么看待鲁迅打周树人呢?',
    '小于90度的是锐角，等于90度的是直角，大于90度的是钝角\n开水有100度，所以开水是钝角吗？',
  ],
}

function openTestForModel(provider: Provider, model: ProviderModel) {
  testTarget.value = resolveProviderModel(provider, model)
  testOut.value = ''
  testShow.value = true
}

function openTestFromModal() {
  const provider = currentModelProvider.value
  const built = buildValidatedModel()
  if (!provider || !built) return
  openTestForModel(provider, built)
}

async function runModelTest() {
  if (testing.value || !testTarget.value) return
  const resolved = testTarget.value
  const sdkModel = createModel(resolved)
  const controller = new AbortController()
  testAbortController = controller
  testing.value = true

  const span = logger.span('LLMTest')
  try {
    const result = streamText({
      model: sdkModel,
      prompt: testIn.value,
      timeout: resolved.timeout,
      abortSignal: controller.signal,
    })
    testOut.value = ''
    for await (const part of result.stream) {
      span.info('TestResStream', part)
      if (part.type === 'reasoning-start') {
        testOut.value += '<思考过程>'
      } else if (part.type === 'reasoning-end') {
        testOut.value += '</思考过程>\n\n'
      } else if (part.type === 'text-delta' || part.type === 'reasoning-delta') {
        testOut.value += part.text
      } else if (part.type === 'error') {
        testOut.value += `\n\nerror: ${part.error}`
      }
    }
  } catch (err) {
    if (controller.signal.aborted) return
    const errMsg = errorHandle(err)
    logger.error('TestAIModelError', err)
    toast.add({ title: errMsg, color: 'error' })
    testOut.value += `\n\nerror: ${errMsg}`
  } finally {
    if (testAbortController === controller) {
      testAbortController = null
    }
    testing.value = false
    span.end()
  }
}

// --- Import / Export ---
function exportProviders() {
  exportJson(jsonClone(modelStore.providers.value), 'AI供应商配置')
}

async function importProviders() {
  try {
    const raw = await importJson<unknown>()
    modelStore.providers.value = parseImportedProviders(raw)
    toast.add({ title: '导入成功，请点击底部「保存配置与模型」', color: 'success' })
  } catch (err) {
    toast.add({ title: `导入失败: ${String(err)}`, color: 'error' })
  }
}
</script>

<template>
  <section class="flex min-w-0 flex-col gap-4">
    <UAlert
      title="供应商模式：一次填写地址与密钥，下挂多个模型"
      description="先新建供应商（填写协议、API 地址、API Key 及可选供应商级高级配置），再添加下属模型 ID。模型会自动继承供应商高级配置并支持深度合并覆盖。选择模型时统一使用「供应商/模型ID」。"
      color="info"
      variant="soft"
    />
    <p class="text-sm text-muted">
      增删改与导入均不会自动保存，请点击页面底部「保存配置与模型」。导出文件包含 API Key，请勿泄露。
    </p>

    <div
      v-if="modelStore.providers.value.length === 0"
      class="rounded-lg border border-dashed border-default p-8 text-center text-sm text-muted"
    >
      尚无供应商，点击右下角「新建供应商」开始配置。
    </div>

    <div v-else class="space-y-4">
      <div
        v-for="(provider, pIndex) in modelStore.providers.value"
        :key="`${provider.name}-${pIndex}`"
        class="rounded-lg border border-default"
      >
        <div
          class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/40 px-4 py-3"
        >
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold">{{ provider.name }}</span>
              <UBadge size="xs" variant="soft" color="primary">{{ provider.protocol }}</UBadge>
              <UBadge
                v-if="hasAdvancedConfig(provider.advanced)"
                size="xs"
                variant="soft"
                color="neutral"
              >
                供应商高级配置
              </UBadge>
            </div>
            <p class="truncate text-xs text-muted" :title="provider.base_url">
              {{ provider.base_url }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-1">
            <UButton size="xs" icon="i-lucide-plus" variant="soft" @click="openAddModel(pIndex)">
              添加模型
            </UButton>
            <UButton size="xs" variant="ghost" color="neutral" @click="openEditProvider(pIndex)">
              编辑
            </UButton>
            <UButton size="xs" variant="ghost" color="neutral" @click="duplicateProvider(pIndex)">
              复制
            </UButton>
            <UButton size="xs" variant="ghost" color="error" @click="removeProvider(pIndex)">
              删除
            </UButton>
          </div>
        </div>

        <div class="divide-y divide-default">
          <div v-if="provider.models.length === 0" class="px-4 py-3 text-xs text-muted">
            该供应商下暂无模型，点击「添加模型」加入模型 ID。
          </div>
          <div
            v-for="(model, mIndex) in provider.models"
            :key="`${model.id}-${mIndex}`"
            class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
          >
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <code class="text-sm font-mono">{{ provider.name }}/{{ model.id }}</code>
              <UBadge
                v-if="hasAdvancedConfig(model.advanced)"
                size="xs"
                variant="outline"
                color="neutral"
              >
                独立高级配置
              </UBadge>
            </div>
            <div class="flex items-center gap-1">
              <UButton
                size="xs"
                variant="link"
                color="neutral"
                @click="openTestForModel(provider, model)"
              >
                测试
              </UButton>
              <UButton
                size="xs"
                variant="link"
                color="primary"
                @click="openEditModel(pIndex, mIndex)"
              >
                编辑
              </UButton>
              <UButton size="xs" variant="link" color="error" @click="removeModel(pIndex, mIndex)">
                删除
              </UButton>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="flex flex-wrap justify-end gap-2 border-t border-default pt-4">
      <UButton color="neutral" variant="outline" @click="exportProviders"> 导出 </UButton>
      <UButton color="neutral" variant="outline" @click="importProviders"> 导入 </UButton>
      <UButton icon="i-lucide-plus" @click="openCreateProvider"> 新建供应商 </UButton>
    </div>

    <!-- 供应商编辑弹窗 -->
    <UModal
      v-model:open="providerModalOpen"
      :title="editingProviderIndex === null ? '新建供应商' : '编辑供应商'"
      :ui="{ content: 'sm:max-w-2xl' }"
      :dismissible="false"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField
            label="接口协议"
            :description="protocolHelpMap[providerDraft.protocol]"
            required
            orientation="vertical"
          >
            <USelect
              v-model="providerDraft.protocol"
              :items="[...MODEL_PROTOCOLS]"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="API 地址"
            description="填写基础地址，不要附加 /chat/completions、/responses 或 /messages。"
            required
            orientation="vertical"
          >
            <UInput
              v-model="providerDraft.base_url"
              :placeholder="protocolPlaceholderMap[providerDraft.protocol]"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="供应商名称"
            description="用于生成「供应商/模型ID」标识；仅支持中英文和数字，留空将按域名自动生成。"
            :error="providerNameError"
            required
            orientation="vertical"
          >
            <UInput
              v-model="providerDraft.name"
              placeholder="例如 openai、deepseek"
              class="w-full"
              @input="providerNameTouched = true"
            />
          </UFormField>

          <UFormField
            label="API Key"
            description="本地服务不需要密钥时可留空。"
            orientation="vertical"
          >
            <UInput
              v-model="providerDraft.api_key"
              :type="showApiKey ? 'text' : 'password'"
              autocomplete="off"
              placeholder="填写 API Key"
              class="w-full"
              :ui="{ trailing: 'pe-1' }"
            >
              <template #trailing>
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  :icon="showApiKey ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                  :aria-label="showApiKey ? '隐藏密钥' : '显示密钥'"
                  @click="showApiKey = !showApiKey"
                />
              </template>
            </UInput>
          </UFormField>

          <USeparator />

          <AdvancedJsonInput
            ref="providerAdvRef"
            v-model="providerDraft.advancedJson"
            label="供应商级高级配置（可选）"
            description="该供应商下所有模型默认继承此配置；模型可单独覆盖或深度合并 headers / body / timeout。"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="providerModalOpen = false">
            取消
          </UButton>
          <UButton @click="saveProviderModal"> 确定 </UButton>
        </div>
      </template>
    </UModal>

    <!-- 模型编辑弹窗 -->
    <UModal
      v-model:open="modelModalOpen"
      :title="editingModelIndex === null ? '添加模型' : '编辑模型'"
      :ui="{ content: 'sm:max-w-2xl' }"
      :dismissible="false"
    >
      <template #body>
        <div v-if="currentModelProvider" class="space-y-4">
          <div class="flex items-center gap-2 text-sm text-muted">
            <span>所属供应商：</span>
            <UBadge variant="soft" color="primary">{{ currentModelProvider.name }}</UBadge>
            <UBadge variant="outline" color="neutral">{{ currentModelProvider.protocol }}</UBadge>
          </div>

          <UFormField
            label="模型 ID"
            description="与供应商控制台中的模型名称一致，支持包含斜杠（如 deepseek-ai/DeepSeek-V3）。"
            required
            orientation="vertical"
          >
            <UInput
              v-model="modelDraft.id"
              placeholder="例如 gpt-4.1、deepseek-chat"
              class="w-full"
            />
            <p v-if="modelDraft.id.trim()" class="mt-1.5 text-xs text-muted">
              模型选择标识：<code class="font-mono text-default"
                >{{ currentModelProvider.name }}/{{ modelDraft.id.trim() }}</code
              >
            </p>
          </UFormField>

          <USeparator />

          <AdvancedJsonInput
            ref="modelAdvRef"
            v-model="modelDraft.advancedJson"
            label="模型级高级配置（可选）"
            description="先继承供应商高级配置，再深度合并此处的 headers / body / timeout，同名字段以此处为准。"
            :inherited="currentModelProvider.advanced"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="modelModalOpen = false">
            取消
          </UButton>
          <UButton color="neutral" @click="openTestFromModal"> 测试 </UButton>
          <UButton @click="saveModelModal"> 确定 </UButton>
        </div>
      </template>
    </UModal>

    <!-- 模型测试侧边栏 -->
    <USlideover
      v-model:open="testShow"
      :title="`模型测试：${testTarget?.ref ?? ''}`"
      :ui="{ content: 'max-w-lg' }"
      :dismissible="false"
    >
      <template #body>
        <UFieldGroup class="mb-4">
          <template v-for="(example, key) in testExample" :key="key">
            <UButton v-for="(item, index) in example" :key="key + index" @click="testIn = item">
              {{ key }} {{ index + 1 }}
            </UButton>
          </template>
        </UFieldGroup>
        <div class="grid grid-cols-2 gap-3">
          <UTextarea v-model="testIn" :rows="9" placeholder="输入提示词" />
          <UTextarea :model-value="testOut" :rows="9" placeholder="模型响应" />
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="outline" @click="testShow = false"> 返回 </UButton>
          <UButton :loading="testing" @click="runModelTest"> 请求 </UButton>
        </div>
      </template>
    </USlideover>
  </section>
</template>
