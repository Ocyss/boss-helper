import type { FormData } from '@/types/formData'

import { DEFAULT_FILTERING_PROMPT, DEFAULT_GREETING_PROMPT } from '../usePrompts/defaults'

export type LegacyFormMigration = [string, (from: Record<string, any>) => Record<string, any>]

export const LEGACY_FORM_MIGRATIONS: LegacyFormMigration[] = [
  [
    '20250826',
    (from) => {
      if (from.salaryRange && typeof from.salaryRange.value === 'string') {
        const [min, max] = (from.salaryRange.value as string).split('-').map(Number)
        from.salaryRange.value = [min ?? 0, max ?? 0, false]
      }
      if (from.companySizeRange && typeof from.companySizeRange.value === 'string') {
        const [min, max] = (from.companySizeRange.value as string).split('-').map(Number)
        from.companySizeRange.value = [min ?? 0, max ?? 0, false]
      }
      return from
    },
  ],
  [
    '20260521',
    (from) => {
      if (from.aiFiltering?.prompt) {
        if (typeof from.aiFiltering.prompt === 'string') {
          from.aiFiltering.prompt = [{ role: 'user', content: from.aiFiltering.prompt }]
        }
      } else if (from.aiFiltering && !from.aiFiltering.promptId) {
        from.aiFiltering = {
          enable: false,
          score: 10,
          ...from.aiFiltering,
          prompt: DEFAULT_FILTERING_PROMPT,
        }
      }
      if (from.aiGreeting?.prompt) {
        if (typeof from.aiGreeting.prompt === 'string') {
          from.aiGreeting.prompt = [{ role: 'user', content: from.aiGreeting.prompt }]
        }
      } else if (from.aiGreeting && !from.aiGreeting.promptId) {
        from.aiGreeting = {
          enable: false,
          ...from.aiGreeting,
          prompt: DEFAULT_GREETING_PROMPT,
        }
      }
      if (from.jobAddress) {
        from.jobAddress = {
          ...from.jobAddress,
          include: true,
        }
      }
      return from
    },
  ],
  [
    '20260718',
    (from) => {
      if (!('delay' in from) || typeof from.delay !== 'object' || from.delay === null) {
        return from
      }
      Object.entries(from.delay as Record<string, number>).forEach(([key, value]) => {
        from[`delay${key.charAt(0).toUpperCase() + key.slice(1)}`] = value
      })
      delete from['delay']
      return from
    },
  ],
]

export function applyLegacyFormMigrations(from: Partial<FormData>): Partial<FormData> {
  let current: Record<string, any> = from
  for (const [version, fn] of LEGACY_FORM_MIGRATIONS) {
    if ((current.version ?? '20240401') >= version) continue
    current = fn(current)
    current.version = version
  }
  return current as Partial<FormData>
}
