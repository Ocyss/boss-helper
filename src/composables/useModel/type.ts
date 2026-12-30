export type ModelProtocol = 'openai-compatible' | 'openai-responses' | 'anthropic-messages'

export const DEFAULT_MODEL_TIMEOUT = 60_000

export interface ModelAdvanced {
  headers?: Record<string, string>
  body?: Record<string, unknown>
  /** 请求超时时间（毫秒），覆盖默认超时 */
  timeout?: number
}

export interface ModelConfData {
  base_url: string
  api_key: string
  model: string
  protocol: ModelProtocol
  advanced: ModelAdvanced
  other?: {
    timeout?: number
  }
}

export function resolveModelTimeout(conf?: Pick<ModelConfData, 'advanced' | 'other'>): number {
  const timeout = conf?.advanced?.timeout ?? conf?.other?.timeout
  return typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? timeout
    : DEFAULT_MODEL_TIMEOUT
}

export interface ModelConf {
  key: string
  name: string
  color?: string
  data?: ModelConfData
}
