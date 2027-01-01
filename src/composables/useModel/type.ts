import deepmerge, { isPlainObject, jsonClone } from '@/utils/deepmerge'

export type ModelProtocol = 'openai-compatible' | 'openai-responses' | 'anthropic-messages'

export const MODEL_PROTOCOLS: readonly ModelProtocol[] = [
  'openai-compatible',
  'openai-responses',
  'anthropic-messages',
]

export const DEFAULT_MODEL_TIMEOUT = 60_000

export interface ModelAdvanced {
  headers?: Record<string, string>
  body?: Record<string, unknown>
  /** 请求超时时间（毫秒），覆盖默认超时 */
  timeout?: number
}

export interface ProviderModel {
  id: string
  advanced?: ModelAdvanced
}

export interface Provider {
  name: string
  protocol: ModelProtocol
  base_url: string
  api_key: string
  advanced?: ModelAdvanced
  models: ProviderModel[]
}

export interface ResolvedModel {
  ref: string
  providerName: string
  protocol: ModelProtocol
  base_url: string
  api_key: string
  model: string
  advanced: ModelAdvanced
  timeout: number
}

/** Legacy flat model schema retained only for migration and old backup import. */
export interface LegacyModelConfData {
  base_url: string
  api_key: string
  model: string
  protocol?: ModelProtocol
  responses?: boolean
  advanced?: ModelAdvanced
  other?: {
    timeout?: number
  }
}

export interface LegacyModelConf {
  key: string
  name: string
  color?: string
  data?: LegacyModelConfData
}

export const PROVIDER_NAME_RE = /^[a-zA-Z0-9\u4e00-\u9fa5]+$/

export function isValidProviderName(name: string): boolean {
  return PROVIDER_NAME_RE.test(name)
}

const TWO_PART_TLDS = new Set([
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'ac.cn',
  'co.uk',
  'org.uk',
  'ac.uk',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.hk',
  'com.tw',
  'com.sg',
  'com.au',
  'co.kr',
  'co.in',
])

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

export function domainToProviderName(baseUrl: string, usedNames?: Iterable<string>): string {
  let base = 'provider'
  try {
    const hostname = new URL(baseUrl.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (hostname === 'localhost') {
      base = 'localhost'
    } else if (IPV4_RE.test(hostname) || hostname.includes(':')) {
      const clean = hostname.replace(/[^a-z0-9]/g, '')
      base = clean ? `ip${clean}` : 'local'
    } else {
      const parts = hostname.split('.').filter(Boolean)
      let label = parts[0] ?? ''
      if (parts.length >= 3 && TWO_PART_TLDS.has(`${parts.at(-2)}.${parts.at(-1)}`)) {
        label = parts.at(-3) ?? label
      } else if (parts.length >= 2) {
        label = parts.at(-2) ?? label
      }
      base = label.replace(/[^a-zA-Z0-9]/g, '') || 'provider'
    }
  } catch {
    base = 'provider'
  }

  if (!usedNames) return base
  const used = new Set(usedNames)
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}${index}`)) index++
  return `${base}${index}`
}

export function formatModelRef(providerName: string, modelId: string): string {
  return `${providerName}/${modelId}`
}

export function parseModelRef(ref?: string): { providerName: string; modelId: string } | null {
  if (!ref) return null
  const sep = ref.indexOf('/')
  if (sep <= 0 || sep === ref.length - 1) return null
  return {
    providerName: ref.slice(0, sep),
    modelId: ref.slice(sep + 1),
  }
}

export function resolveModelTimeout(advanced?: ModelAdvanced): number {
  const timeout = advanced?.timeout
  return typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? timeout
    : DEFAULT_MODEL_TIMEOUT
}

export function hasAdvancedConfig(advanced?: ModelAdvanced): boolean {
  if (!advanced) return false
  return (
    advanced.timeout !== undefined ||
    (isPlainObject(advanced.headers) && Object.keys(advanced.headers).length > 0) ||
    (isPlainObject(advanced.body) && Object.keys(advanced.body).length > 0)
  )
}

export function normalizeAdvanced(advanced?: ModelAdvanced): ModelAdvanced | undefined {
  if (!isPlainObject(advanced)) return undefined
  const result: ModelAdvanced = {}
  if (isPlainObject(advanced.headers) && Object.keys(advanced.headers).length > 0) {
    result.headers = jsonClone(advanced.headers as Record<string, string>)
  }
  if (isPlainObject(advanced.body) && Object.keys(advanced.body).length > 0) {
    result.body = jsonClone(advanced.body as Record<string, unknown>)
  }
  if (
    typeof advanced.timeout === 'number' &&
    Number.isFinite(advanced.timeout) &&
    advanced.timeout > 0
  ) {
    result.timeout = advanced.timeout
  }
  return Object.keys(result).length > 0 ? result : undefined
}

export function mergeModelAdvanced(
  providerAdv?: ModelAdvanced,
  modelAdv?: ModelAdvanced,
): ModelAdvanced {
  const hasProvider = hasAdvancedConfig(providerAdv)
  const hasModel = hasAdvancedConfig(modelAdv)
  if (!hasProvider && !hasModel) return {}
  if (!hasModel) return jsonClone(providerAdv!)
  if (!hasProvider) return jsonClone(modelAdv!)
  return deepmerge<ModelAdvanced>(providerAdv!, modelAdv!)
}

export function resolveProviderModel(provider: Provider, model: ProviderModel): ResolvedModel {
  const advanced = mergeModelAdvanced(provider.advanced, model.advanced)
  return {
    ref: formatModelRef(provider.name, model.id),
    providerName: provider.name,
    protocol: provider.protocol,
    base_url: provider.base_url,
    api_key: provider.api_key,
    model: model.id,
    advanced,
    timeout: resolveModelTimeout(advanced),
  }
}

const ALLOWED_ADVANCED_KEYS = new Set(['headers', 'body', 'timeout'])

export function parseAdvancedJson(raw: string): { value?: ModelAdvanced; error?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { value: undefined }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { error: 'JSON 格式无效，请检查引号、逗号和括号。' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: '请输入 JSON 对象，例如 {}。' }
  }
  const obj = parsed as Record<string, unknown>
  const unknownKey = Object.keys(obj).find((key) => !ALLOWED_ADVANCED_KEYS.has(key))
  if (unknownKey) {
    return {
      error: `不支持顶层字段 "${unknownKey}"，仅支持 headers、body、timeout（模型参数请放在 body 内）。`,
    }
  }
  for (const key of ['headers', 'body'] as const) {
    if (
      obj[key] !== undefined &&
      (!obj[key] || typeof obj[key] !== 'object' || Array.isArray(obj[key]))
    ) {
      return { error: `${key} 必须是 JSON 对象。` }
    }
  }
  if (
    obj.headers &&
    Object.values(obj.headers as Record<string, unknown>).some((v) => typeof v !== 'string')
  ) {
    return { error: 'headers 的值必须是字符串。' }
  }
  if (
    obj.timeout !== undefined &&
    (typeof obj.timeout !== 'number' || !Number.isFinite(obj.timeout) || obj.timeout <= 0)
  ) {
    return { error: 'timeout 必须是大于 0 的数字（单位：毫秒）。' }
  }
  return { value: normalizeAdvanced(obj as ModelAdvanced) }
}
