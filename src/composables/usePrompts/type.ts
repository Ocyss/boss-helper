import type { Prompt } from '@/types/formData'

export type AiPromptKind = 'aiGreeting' | 'aiFiltering' | 'aiReply'

export interface PromptPresetBase {
  id: string
  name: string
  prompt: Prompt
}

export interface GreetingPromptPreset extends PromptPresetBase {
  json?: boolean
  beforeImages?: string[]
  afterImages?: string[]
}

export interface FilteringPromptPreset extends PromptPresetBase {
  score: number
}

export interface ReplyPromptPreset extends PromptPresetBase {}

export interface PromptStore {
  aiGreeting: GreetingPromptPreset[]
  aiFiltering: FilteringPromptPreset[]
  aiReply: ReplyPromptPreset[]
}

export type PromptPresetOf<K extends AiPromptKind> = PromptStore[K][number]
