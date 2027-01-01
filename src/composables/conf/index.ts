import { reactiveComputed, useSessionStorage, useStorageAsync, watchThrottled } from '@vueuse/core'
import { computed, reactive, ref, toRaw } from 'vue'

import { counter, ExtStorage } from '@/message'
import type { ConfigLevel, FormData } from '@/types/formData'
import deepmerge, { jsonClone } from '@/utils/deepmerge'
import { exportJson, importJson } from '@/utils/jsonImportExport'
import { logger } from '@/utils/logger'

import { useAccounts } from '../useAccounts'
import {
  AI_MIGRATION_VERSION,
  ensureAiMigrated,
  FORM_PRESETS_KEY,
  formDataStorageKey,
  LEGACY_MODEL_MAP_KEY,
  migrateFormDataAi,
} from '../useModel/migrate'
import { DEFAULT_PROMPT_ID, usePrompts } from '../usePrompts'
import { defaultFormData } from './info'
import { applyLegacyFormMigrations } from './migrations'

export * from './info'

export const appearanceConf = useStorageAsync(
  'appearance-conf',
  {
    jobView: 'cards' as 'cards' | 'table',
    tableHeight: 42, // 单位：10px
    hideHeader: false,
    changeIcon: false,
    dynamicTitle: false,
    changeBackground: false,
    blurCard: false,
    listSink: false,
    contentWidth: 1136,
    contentOffset: 25, // 0-25, 25则为关闭
    leftChat: false,
    chatBoxWidth: 600,
    defaultShowChatBox: false,
  },
  ExtStorage,
  { mergeDefaults: true },
)

const isLoading = ref(true)
const formData: FormData = reactive(jsonClone(defaultFormData))
const selectedPresets = useSessionStorage<Record<string, string>>('HelperPresets', {})
const accountState = useAccounts()
const formDataPreset = computed({
  get: () =>
    selectedPresets.value[accountState.activeAccount.value] ??
    accountState.currentAccount.value?.preset ??
    'default',
  set: (value: string) => {
    selectedPresets.value[accountState.activeAccount.value] = value
  },
})

const formDataKey = () => formDataStorageKey(formDataPreset.value)

watchThrottled(
  formData,
  (v) => {
    logger.debug('formData改变', toRaw(v))
  },
  { throttle: 2000 },
)

function normalizeConfigLevel(level: unknown): ConfigLevel {
  if (level === 'expert' || level === 'advanced') return 'advanced'
  if (level === 'intermediate') return 'intermediate'
  return 'beginner'
}

export const useConf = () => {
  const toast = useToast()
  const prompts = usePrompts()

  async function formDataHandler(from: Partial<FormData>, presetLabel = '导入预设') {
    try {
      from = applyLegacyFormMigrations(from)
      if ('configLevel' in from && from.configLevel !== undefined) {
        from.configLevel = normalizeConfigLevel(from.configLevel)
      }
      if ((from?.version ?? '20240401') < AI_MIGRATION_VERSION) {
        const legacyKeyMap =
          (await counter.storageGet<Record<string, string>>(LEGACY_MODEL_MAP_KEY, {})) ?? {}
        from = migrateFormDataAi(from, {
          presetId: formDataPreset.value,
          presetLabel,
          promptStore: prompts.promptStore,
          legacyKeyMap,
        })
      }
      // Ensure promptIds always reference an existing prompt preset (e.g. after importing a preset from another machine).
      for (const kind of ['aiGreeting', 'aiFiltering', 'aiReply'] as const) {
        const ai = from[kind]
        if (ai && !prompts.promptStore[kind].some((p) => p.id === ai.promptId)) {
          ai.promptId = prompts.promptStore[kind][0]?.id ?? DEFAULT_PROMPT_ID
        }
      }
    } catch (err) {
      logger.error('用户配置初始化失败', err)
      toast.add({
        title: `用户配置初始化失败: ${String(err)}`,
        color: 'error',
      })
    }
    return from
  }

  async function init() {
    isLoading.value = true
    try {
      await ensureAiMigrated()
      await Promise.all([accountState.init(), prompts.initPrompts()])
      let from = await counter.storageGet<Partial<FormData>>(formDataKey(), {})
      from = (await formDataHandler(from)) ?? from
      const data = deepmerge<FormData>(jsonClone(defaultFormData), from)
      Object.assign(formData, data)
    } catch (e) {
      toast.add({
        title: `配置加载失败: ${String(e)}`,
        color: 'error',
      })
      logger.error('配置加载失败', e)
    } finally {
      isLoading.value = false
    }
  }

  async function confSaving(options?: { silent?: boolean } | Event) {
    try {
      await counter.storageSet(formDataKey(), jsonClone(formData))

      if (!options || !('silent' in options) || !options.silent) {
        toast.add({ title: '保存成功', color: 'success' })
      }
      logger.debug('formData保存')
    } catch (error: any) {
      toast.add({
        title: `保存失败: ${error.message}`,
        color: 'error',
      })
      throw error
    }
  }

  async function confReload() {
    const raw = await counter.storageGet<Partial<FormData>>(formDataKey(), {})
    if (raw && 'configLevel' in raw && raw.configLevel !== undefined) {
      raw.configLevel = normalizeConfigLevel(raw.configLevel)
    }
    const v = deepmerge<FormData>(jsonClone(defaultFormData), raw)
    Object.assign(formData, v)
    logger.debug('formData已重置')
    toast.add({
      title: '重置成功',
      color: 'success',
    })
  }

  async function confExport() {
    const data = deepmerge<FormData>(
      jsonClone(defaultFormData),
      await counter.storageGet(formDataKey(), {}),
    )
    exportJson(data, '打招呼配置')
  }

  async function confImport() {
    let jsonData = await importJson<Partial<FormData>>()
    jsonData = (await formDataHandler(jsonData, '导入预设')) ?? jsonData
    const data = deepmerge<FormData>(jsonClone(defaultFormData), jsonData)
    Object.assign(formData, data)
    toast.add({
      title: '导入成功, 切记要手动保存哦',
      color: 'success',
    })
  }

  function confRecommend() {
    deepmerge(
      formData,
      [
        'deliveryLimit',
        'activityFilter',
        'friendStatus',
        'sameCompanyFilter',
        'sameHrFilter',
        'goldHunterFilter',
        'notification',
        'useCache',
        'delayDeliveryStarts',
        'delayDeliveryInterval',
        'delayDeliveryPageNext',
      ].reduce(
        (result, key) => {
          result[key] = jsonClone(defaultFormData[key as keyof FormData])
          return result
        },
        {} as Record<string, any>,
      ),
      { clone: false },
    )
    logger.debug('formData推荐配置已应用')
    toast.add({
      title: '推荐配置已应用, 不会自动保存, 请手动保存或重载恢复',
      color: 'success',
    })
  }

  function confDelete() {
    Object.assign(formData, jsonClone(defaultFormData))
    logger.debug('formData已清空')
    toast.add({
      title: '配置清空成功, 不会自动保存, 请手动保存或重载恢复',
      color: 'success',
    })
  }

  const order: Record<ConfigLevel, number> = {
    beginner: 1,
    intermediate: 2,
    advanced: 3,
  }

  const configLevel = reactiveComputed(() => {
    const val = order[normalizeConfigLevel(formData.configLevel)]
    return {
      intermediate: order['intermediate'] <= val,
      advanced: order['advanced'] <= val,
    }
  })

  async function switchPreset(value: string) {
    isLoading.value = true
    try {
      formDataPreset.value = value
      await init()
    } catch (e) {
      toast.add({
        title: `预设切换失败: ${String(e)}`,
        color: 'error',
      })
      logger.error('预设切换失败', e)
    } finally {
      isLoading.value = false
    }
  }

  /** Propagates provider/model renames to other stored presets so references never break. */
  async function rewriteModelRefsAcrossPresets(renames: Map<string, string>) {
    if (renames.size === 0) return
    const rewriteTarget = (target: Partial<FormData>) => {
      let changed = false
      for (const kind of ['aiGreeting', 'aiFiltering', 'aiReply'] as const) {
        const cur = target[kind]?.model
        if (cur && renames.has(cur)) {
          target[kind]!.model = renames.get(cur)
          changed = true
        }
      }
      return changed
    }
    rewriteTarget(formData)

    const presets =
      (await counter.storageGet<{ value: string }[]>(FORM_PRESETS_KEY, [{ value: 'default' }])) ??
      []
    const ids = new Set<string>(['default', ...presets.map((p) => p.value)])
    ids.delete(formDataPreset.value)
    for (const id of ids) {
      const key = formDataStorageKey(id)
      const raw = await counter.storageGet<Partial<FormData> | null>(key, null)
      if (raw && rewriteTarget(raw)) {
        await counter.storageSet(key, raw)
      }
    }
  }

  return {
    confInit: init,
    confSaving,
    confReload,
    confExport,
    confImport,
    confDelete,
    confRecommend,
    formDataKey,
    defaultFormData,
    formData,
    configLevel,
    formDataPreset,
    switchPreset,
    rewriteModelRefsAcrossPresets,
    isLoading,
  }
}
