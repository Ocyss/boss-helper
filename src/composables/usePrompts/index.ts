import { reactive } from 'vue'

import { counter } from '@/message'
import { jsonClone } from '@/utils/deepmerge'
import { logger } from '@/utils/logger'

import { ensureAiMigrated, PROMPTS_KEY } from '../useModel/migrate'
import {
  createDefaultFilteringPreset,
  createDefaultGreetingPreset,
  createDefaultPromptStore,
  createDefaultReplyPreset,
  DEFAULT_PROMPT_ID,
} from './defaults'
import type {
  AiPromptKind,
  FilteringPromptPreset,
  GreetingPromptPreset,
  PromptPresetOf,
  PromptStore,
  ReplyPromptPreset,
} from './type'

export * from './defaults'
export * from './type'

const promptStore = reactive<PromptStore>(createDefaultPromptStore())

function normalizeStore(raw?: Partial<PromptStore> | null): PromptStore {
  const defaults = createDefaultPromptStore()
  return {
    aiGreeting:
      Array.isArray(raw?.aiGreeting) && raw.aiGreeting.length > 0
        ? raw.aiGreeting
        : defaults.aiGreeting,
    aiFiltering:
      Array.isArray(raw?.aiFiltering) && raw.aiFiltering.length > 0
        ? raw.aiFiltering
        : defaults.aiFiltering,
    aiReply: Array.isArray(raw?.aiReply) && raw.aiReply.length > 0 ? raw.aiReply : defaults.aiReply,
  }
}

export function usePrompts() {
  const toast = useToast()

  async function init() {
    await ensureAiMigrated()
    const stored = await counter.storageGet<Partial<PromptStore> | null>(PROMPTS_KEY, null)
    const normalized = normalizeStore(stored)
    promptStore.aiGreeting = normalized.aiGreeting
    promptStore.aiFiltering = normalized.aiFiltering
    promptStore.aiReply = normalized.aiReply
    logger.debug('ai prompt 预设数据', normalized)
  }

  async function save(options: { silent?: boolean } = {}) {
    await counter.storageSet(PROMPTS_KEY, jsonClone(promptStore))
    if (!options.silent) {
      toast.add({ title: 'Prompt 预设已保存', color: 'success' })
    }
  }

  function getPreset<K extends AiPromptKind>(kind: K, id?: string): PromptPresetOf<K> {
    const list = promptStore[kind] as PromptPresetOf<K>[]
    return list.find((item) => item.id === id) ?? list[0]!
  }

  function getGreetingPrompt(id?: string): GreetingPromptPreset {
    return getPreset('aiGreeting', id)
  }

  function getFilteringPrompt(id?: string): FilteringPromptPreset {
    return getPreset('aiFiltering', id)
  }

  function getReplyPrompt(id?: string): ReplyPromptPreset {
    return getPreset('aiReply', id)
  }

  function createPreset<K extends AiPromptKind>(kind: K, name: string): PromptPresetOf<K> {
    const id = crypto.randomUUID()
    const cleanName = name.trim() || '新预设'
    if (kind === 'aiGreeting') {
      const preset = createDefaultGreetingPreset(id, cleanName)
      promptStore.aiGreeting.push(preset)
      return preset as PromptPresetOf<K>
    }
    if (kind === 'aiFiltering') {
      const preset = createDefaultFilteringPreset(id, cleanName)
      promptStore.aiFiltering.push(preset)
      return preset as PromptPresetOf<K>
    }
    const preset = createDefaultReplyPreset(id, cleanName)
    promptStore.aiReply.push(preset)
    return preset as PromptPresetOf<K>
  }

  function duplicatePreset<K extends AiPromptKind>(
    kind: K,
    sourceId: string,
    name?: string,
  ): PromptPresetOf<K> {
    const source = getPreset(kind, sourceId)
    const cloned = jsonClone(source)
    cloned.id = crypto.randomUUID()
    cloned.name = name?.trim() || `${source.name} 副本`
    ;(promptStore[kind] as PromptPresetOf<K>[]).push(cloned)
    return cloned
  }

  function renamePreset(kind: AiPromptKind, id: string, name: string): boolean {
    const clean = name.trim()
    if (!clean) return false
    const target = promptStore[kind].find((item) => item.id === id)
    if (!target) return false
    target.name = clean
    return true
  }

  function deletePreset(kind: AiPromptKind, id: string): boolean {
    if (id === DEFAULT_PROMPT_ID) return false
    const list = promptStore[kind]
    if (list.length <= 1) return false
    const index = list.findIndex((item) => item.id === id)
    if (index === -1) return false
    list.splice(index, 1)
    return true
  }

  return {
    promptStore,
    initPrompts: init,
    savePrompts: save,
    getPreset,
    getGreetingPrompt,
    getFilteringPrompt,
    getReplyPrompt,
    createPreset,
    duplicatePreset,
    renamePreset,
    deletePreset,
  }
}
