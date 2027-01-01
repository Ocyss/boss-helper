import type { SelectMenuItem } from '@nuxt/ui'
import { computed, ref } from 'vue'

import { counter } from '@/message'
import { jsonClone } from '@/utils/deepmerge'
import { logger } from '@/utils/logger'

import { ensureAiMigrated, PROVIDERS_KEY } from './migrate'
import type { Provider, ResolvedModel } from './type'
import { resolveProviderModel } from './type'

export * from './chatModel'
export * from './migrate'
export * from './type'

const providers = ref<Provider[]>([])
const pendingRenames = new Map<string, string>()

const modelMap = computed<Map<string, ResolvedModel>>(() => {
  const map = new Map<string, ResolvedModel>()
  for (const provider of providers.value) {
    for (const model of provider.models) {
      const resolved = resolveProviderModel(provider, model)
      map.set(resolved.ref, resolved)
    }
  }
  return map
})

const modelGroups = computed<SelectMenuItem[][]>(() =>
  providers.value
    .filter((provider) => provider.models.length > 0)
    .map((provider) => [
      { type: 'label' as const, label: `${provider.name} (${provider.protocol})` },
      ...provider.models.map((model) => {
        const refId = `${provider.name}/${model.id}`
        return {
          label: refId,
          value: refId,
        }
      }),
    ]),
)

export const useModel = () => {
  const toast = useToast()

  async function init() {
    await ensureAiMigrated()
    const data = await counter.storageGet<Provider[]>(PROVIDERS_KEY, [])
    logger.debug('ai供应商数据', data)
    providers.value = Array.isArray(data) ? data : []
  }

  async function save(options: { silent?: boolean } = {}) {
    await counter.storageSet(PROVIDERS_KEY, jsonClone(providers.value))
    if (!options.silent) {
      toast.add({
        title: '保存成功',
        color: 'success',
      })
    }
  }

  function resolveModel(refId?: string): ResolvedModel | undefined {
    return refId ? modelMap.value.get(refId) : undefined
  }

  function recordRename(oldRef: string, newRef: string) {
    if (!oldRef || !newRef || oldRef === newRef) return
    // Collapse chained renames: A -> B followed by B -> C becomes A -> C
    let chained = false
    for (const [origin, target] of pendingRenames.entries()) {
      if (target === oldRef) {
        pendingRenames.set(origin, newRef)
        chained = true
      }
    }
    if (!chained) pendingRenames.set(oldRef, newRef)
  }

  function consumeRenames(): Map<string, string> {
    const copy = new Map(pendingRenames)
    pendingRenames.clear()
    return copy
  }

  function clearRenames() {
    pendingRenames.clear()
  }

  return {
    initModel: init,
    saveModel: save,
    providers,
    modelMap,
    modelGroups,
    resolveModel,
    recordRename,
    consumeRenames,
    clearRenames,
  }
}
