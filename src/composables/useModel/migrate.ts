import { counter } from '@/message'
import type { FormData, Prompt } from '@/types/formData'
import { isPlainObject, jsonClone } from '@/utils/deepmerge'
import { logger } from '@/utils/logger'

import { applyLegacyFormMigrations } from '../conf/migrations'
import {
  createDefaultPromptStore,
  DEFAULT_FILTERING_PROMPT,
  DEFAULT_GREETING_PROMPT,
  DEFAULT_PROMPT_ID,
  DEFAULT_REPLY_PROMPT,
} from '../usePrompts/defaults'
import type {
  AiPromptKind,
  FilteringPromptPreset,
  GreetingPromptPreset,
  PromptStore,
  ReplyPromptPreset,
} from '../usePrompts/type'
import type { LegacyModelConf, ModelAdvanced, ModelProtocol, Provider, ProviderModel } from './type'
import {
  domainToProviderName,
  formatModelRef,
  isValidProviderName,
  MODEL_PROTOCOLS,
  normalizeAdvanced,
  parseModelRef,
} from './type'

export const PROVIDERS_KEY = 'local:ai-providers'
export const PROMPTS_KEY = 'local:ai-prompts'
export const LEGACY_MODEL_MAP_KEY = 'local:ai-legacy-model-map'
export const LEGACY_MODEL_KEY = 'conf-model'
export const FORM_PRESETS_KEY = 'local:FormDataPreses'
export const AI_MIGRATION_VERSION = '20270101'

export function formDataStorageKey(presetId: string): string {
  return presetId !== 'default'
    ? `local:web-geek-job-FormData-${presetId}`
    : 'local:web-geek-job-FormData'
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function normalizeProtocol(protocol?: unknown, responses?: unknown): ModelProtocol {
  if (typeof protocol === 'string' && MODEL_PROTOCOLS.includes(protocol as ModelProtocol)) {
    return protocol as ModelProtocol
  }
  return responses === true ? 'openai-responses' : 'openai-compatible'
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

function extractLegacyAdvanced(data: LegacyModelConf['data']): ModelAdvanced | undefined {
  if (!data) return undefined
  const merged: ModelAdvanced = isPlainObject(data.advanced) ? jsonClone(data.advanced) : {}
  if (merged.timeout === undefined && typeof data.other?.timeout === 'number') {
    merged.timeout = data.other.timeout
  }
  return normalizeAdvanced(merged)
}

interface LegacyBucket {
  protocol: ModelProtocol
  base_url: string
  api_key: string
  models: Map<string, { advanced?: ModelAdvanced; advSig: string; legacyKeys: string[] }>
}

/**
 * Pure migration: merges legacy flat ModelConf[] into Provider[] grouped by
 * (normalized base_url, api_key, protocol) and outputs a legacy key -> "provider/model" map.
 */
export function migrateLegacyModels(legacy: LegacyModelConf[]): {
  providers: Provider[]
  keyMap: Record<string, string>
} {
  const groups = new Map<string, LegacyBucket[]>()

  for (const item of legacy ?? []) {
    const data = item?.data
    if (!data) continue
    const base_url = normalizeBaseUrl(data.base_url ?? '')
    const modelId = (data.model ?? '').trim()
    if (!base_url || !modelId) continue

    const protocol = normalizeProtocol(data.protocol, data.responses)
    const api_key = (data.api_key ?? '').trim()
    const advanced = extractLegacyAdvanced(data)
    const advSig = stableStringify(advanced ?? {})
    const groupKey = `${protocol}\0${base_url}\0${api_key}`

    let buckets = groups.get(groupKey)
    if (!buckets) {
      buckets = []
      groups.set(groupKey, buckets)
    }

    let target = buckets.find((bucket) => {
      const existing = bucket.models.get(modelId)
      return !existing || existing.advSig === advSig
    })
    if (!target) {
      target = { protocol, base_url, api_key, models: new Map() }
      buckets.push(target)
    }

    const entry = target.models.get(modelId)
    if (entry) {
      if (item.key) entry.legacyKeys.push(item.key)
    } else {
      target.models.set(modelId, {
        advanced,
        advSig,
        legacyKeys: item.key ? [item.key] : [],
      })
    }
  }

  const providers: Provider[] = []
  const keyMap: Record<string, string> = {}
  const usedNames = new Set<string>()

  for (const buckets of groups.values()) {
    for (const bucket of buckets) {
      const name = domainToProviderName(bucket.base_url, usedNames)
      usedNames.add(name)

      const entries = Array.from(bucket.models.entries())
      const firstEntry = entries[0]?.[1]
      const allSameAdvanced =
        Boolean(firstEntry?.advanced) && entries.every(([, m]) => m.advSig === firstEntry!.advSig)

      const providerAdvanced = allSameAdvanced ? jsonClone(firstEntry!.advanced!) : undefined
      const models: ProviderModel[] = entries.map(([id, m]) => {
        const ref = formatModelRef(name, id)
        for (const oldKey of m.legacyKeys) {
          keyMap[oldKey] = ref
        }
        return allSameAdvanced || !m.advanced ? { id } : { id, advanced: jsonClone(m.advanced) }
      })

      providers.push({
        name,
        protocol: bucket.protocol,
        base_url: bucket.base_url,
        api_key: bucket.api_key,
        ...(providerAdvanced ? { advanced: providerAdvanced } : {}),
        models,
      })
    }
  }

  return { providers, keyMap }
}

/** Accepts either new Provider[] or legacy ModelConf[] JSON when importing. */
export function parseImportedProviders(raw: unknown): Provider[] {
  if (!Array.isArray(raw)) {
    throw new Error('导入文件必须是数组格式')
  }
  if (raw.length === 0) return []

  const isLegacy = raw.every((item) => isPlainObject(item) && !Array.isArray(item.models))
  if (isLegacy) {
    return migrateLegacyModels(raw as LegacyModelConf[]).providers
  }

  const usedNames = new Set<string>()
  const result: Provider[] = []
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const base_url = normalizeBaseUrl(typeof item.base_url === 'string' ? item.base_url : '')
    if (!base_url) continue

    let name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!isValidProviderName(name) || usedNames.has(name)) {
      name = domainToProviderName(base_url, usedNames)
    }
    usedNames.add(name)

    const protocol = normalizeProtocol(item.protocol)
    const api_key = typeof item.api_key === 'string' ? item.api_key.trim() : ''
    const advanced = normalizeAdvanced(item.advanced as ModelAdvanced | undefined)

    const seenModels = new Set<string>()
    const models: ProviderModel[] = []
    if (Array.isArray(item.models)) {
      for (const m of item.models) {
        const rawId =
          typeof m === 'string' ? m : isPlainObject(m) && typeof m.id === 'string' ? m.id : ''
        const id = rawId.trim()
        if (!id || seenModels.has(id)) continue
        seenModels.add(id)
        const modelAdv = isPlainObject(m)
          ? normalizeAdvanced(m.advanced as ModelAdvanced | undefined)
          : undefined
        models.push(modelAdv ? { id, advanced: modelAdv } : { id })
      }
    }

    result.push({
      name,
      protocol,
      base_url,
      api_key,
      ...(advanced ? { advanced } : {}),
      models,
    })
  }
  return result
}

function defaultPromptFor(kind: AiPromptKind): Prompt {
  if (kind === 'aiFiltering') return jsonClone(DEFAULT_FILTERING_PROMPT)
  if (kind === 'aiReply') return jsonClone(DEFAULT_REPLY_PROMPT)
  return jsonClone(DEFAULT_GREETING_PROMPT)
}

function normalizePromptArray(raw: unknown, kind: AiPromptKind): Prompt {
  if (typeof raw === 'string' && raw.trim()) {
    return [{ role: 'user', content: raw }]
  }
  if (Array.isArray(raw) && raw.length > 0) {
    const valid = raw
      .filter((m): m is Prompt[number] => isPlainObject(m) && typeof m.content === 'string')
      .map((m) => ({
        role: (m.role === 'system' || m.role === 'assistant' ? m.role : 'user') as
          | 'system'
          | 'user'
          | 'assistant',
        content: m.content,
      }))
    if (valid.length > 0) return valid
  }
  return defaultPromptFor(kind)
}

function presetPayloadSignature(kind: AiPromptKind, preset: Record<string, any>): string {
  if (kind === 'aiGreeting') {
    return stableStringify({
      prompt: preset.prompt,
      json: Boolean(preset.json),
      beforeImages: preset.beforeImages ?? [],
      afterImages: preset.afterImages ?? [],
    })
  }
  if (kind === 'aiFiltering') {
    return stableStringify({
      prompt: preset.prompt,
      score: typeof preset.score === 'number' ? preset.score : 10,
    })
  }
  return stableStringify({ prompt: preset.prompt })
}

function uniquePromptName(base: string, existing: { name: string }[]): string {
  const clean = base.trim() || '预设'
  const used = new Set(existing.map((p) => p.name))
  if (!used.has(clean)) return clean
  let i = 2
  while (used.has(`${clean}${i}`)) i++
  return `${clean}${i}`
}

export interface FormDataAiMigrationContext {
  presetId: string
  presetLabel: string
  promptStore: PromptStore
  legacyKeyMap: Record<string, string>
  defaultSlotOverwritable?: Record<AiPromptKind, boolean>
}

/**
 * Pure migration for a single FormData object to version 20270101:
 * - pairs legacy model key -> "provider/model" via legacyKeyMap
 * - extracts inline prompt + coupled params into promptStore (deduplicated by content)
 */
export function migrateFormDataAi(
  from: Partial<FormData>,
  ctx: FormDataAiMigrationContext,
): Partial<FormData> {
  const kinds: AiPromptKind[] = ['aiGreeting', 'aiFiltering', 'aiReply']

  for (const kind of kinds) {
    const raw = (from as Record<string, any>)[kind] as Record<string, any> | undefined
    const list = ctx.promptStore[kind]

    if (!raw || !isPlainObject(raw)) {
      ;(from as Record<string, any>)[kind] = {
        enable: false,
        promptId: DEFAULT_PROMPT_ID,
      }
      continue
    }

    let model = typeof raw.model === 'string' ? raw.model.trim() : undefined
    if (model && ctx.legacyKeyMap[model]) {
      model = ctx.legacyKeyMap[model]
    } else if (model && !parseModelRef(model)) {
      model = undefined
    }

    let promptId: string
    const hasInlinePrompt = raw.prompt !== undefined

    if (!hasInlinePrompt && typeof raw.promptId === 'string' && raw.promptId.trim()) {
      promptId = list.some((p) => p.id === raw.promptId)
        ? raw.promptId
        : (list[0]?.id ?? DEFAULT_PROMPT_ID)
    } else if (!hasInlinePrompt) {
      promptId = list[0]?.id ?? DEFAULT_PROMPT_ID
    } else {
      const prompt = normalizePromptArray(raw.prompt, kind)
      const payload =
        kind === 'aiGreeting'
          ? {
              prompt,
              json: Boolean(raw.json),
              beforeImages: Array.isArray(raw.beforeImages) ? [...raw.beforeImages] : [],
              afterImages: Array.isArray(raw.afterImages) ? [...raw.afterImages] : [],
            }
          : kind === 'aiFiltering'
            ? {
                prompt,
                score: typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : 10,
              }
            : { prompt }

      const sig = presetPayloadSignature(kind, payload)
      const matched = list.find((p) => presetPayloadSignature(kind, p) === sig)

      if (matched) {
        promptId = matched.id
      } else if (
        ctx.presetId === 'default' &&
        ctx.defaultSlotOverwritable?.[kind] &&
        list[0]?.id === DEFAULT_PROMPT_ID
      ) {
        Object.assign(list[0], payload)
        ctx.defaultSlotOverwritable[kind] = false
        promptId = DEFAULT_PROMPT_ID
      } else {
        const id = crypto.randomUUID()
        const name = uniquePromptName(ctx.presetLabel || '迁移预设', list)
        if (kind === 'aiGreeting') {
          ctx.promptStore.aiGreeting.push({
            id,
            name,
            ...(payload as Omit<GreetingPromptPreset, 'id' | 'name'>),
          })
        } else if (kind === 'aiFiltering') {
          ctx.promptStore.aiFiltering.push({
            id,
            name,
            ...(payload as Omit<FilteringPromptPreset, 'id' | 'name'>),
          })
        } else {
          ctx.promptStore.aiReply.push({
            id,
            name,
            ...(payload as Omit<ReplyPromptPreset, 'id' | 'name'>),
          })
        }
        promptId = id
      }
    }

    ;(from as Record<string, any>)[kind] = {
      enable: Boolean(raw.enable),
      ...(model ? { model } : {}),
      promptId,
    }
  }

  from.version = AI_MIGRATION_VERSION
  return from
}

let migrationPromise: Promise<void> | null = null

export function ensureAiMigrated(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = runOneTimeAiMigration().catch((err) => {
      migrationPromise = null
      throw err
    })
  }
  return migrationPromise
}

async function runOneTimeAiMigration(): Promise<void> {
  const [existingProviders, existingPrompts] = await Promise.all([
    counter.storageGet<Provider[] | null>(PROVIDERS_KEY, null),
    counter.storageGet<PromptStore | null>(PROMPTS_KEY, null),
  ])

  if (existingProviders !== null && existingPrompts !== null) {
    return
  }

  let legacyKeyMap: Record<string, string> =
    (await counter.storageGet<Record<string, string>>(LEGACY_MODEL_MAP_KEY, {})) ?? {}

  if (existingProviders === null) {
    const legacyModels = (await counter.storageGet<LegacyModelConf[]>(LEGACY_MODEL_KEY, [])) ?? []
    const { providers, keyMap } = migrateLegacyModels(legacyModels)
    legacyKeyMap = { ...legacyKeyMap, ...keyMap }
    await counter.storageSet(PROVIDERS_KEY, providers)
    if (Object.keys(legacyKeyMap).length > 0) {
      await counter.storageSet(LEGACY_MODEL_MAP_KEY, legacyKeyMap)
    }
    logger.info('AI供应商配置一次性迁移完成', {
      legacyCount: legacyModels.length,
      providerCount: providers.length,
    })
  }

  if (existingPrompts === null) {
    const promptStore = createDefaultPromptStore()
    const defaultSlotOverwritable: Record<AiPromptKind, boolean> = {
      aiGreeting: true,
      aiFiltering: true,
      aiReply: true,
    }

    const storedPresets =
      (await counter.storageGet<{ label: string; value: string }[]>(FORM_PRESETS_KEY, [
        { label: '默认配置', value: 'default' },
      ])) ?? []

    // Ensure 'default' runs first so its customized prompt naturally becomes the '默认' prompt preset.
    const presetMap = new Map<string, string>()
    presetMap.set('default', '默认配置')
    for (const preset of storedPresets) {
      if (preset?.value) presetMap.set(preset.value, preset.label || preset.value)
    }

    for (const [presetId, presetLabel] of presetMap.entries()) {
      const storageKey = formDataStorageKey(presetId)
      const raw = await counter.storageGet<Partial<FormData> | null>(storageKey, null)
      if (!raw || !isPlainObject(raw) || Object.keys(raw).length === 0) continue
      if ((raw.version ?? '20240401') >= AI_MIGRATION_VERSION) continue

      const step1 = applyLegacyFormMigrations(jsonClone(raw))
      const migrated = migrateFormDataAi(step1, {
        presetId,
        presetLabel,
        promptStore,
        legacyKeyMap,
        defaultSlotOverwritable,
      })
      await counter.storageSet(storageKey, migrated)
    }

    await counter.storageSet(PROMPTS_KEY, promptStore)
    logger.info('AI Prompt 预设一次性迁移完成', {
      greetingCount: promptStore.aiGreeting.length,
      filteringCount: promptStore.aiFiltering.length,
    })
  }
}
