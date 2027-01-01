import { renderTemplate } from '@/utils/ai'
import type { HelperContext } from '~/composables/useHelper'

import { sameCompanyKey, sameHrKey } from '../../entrypoints/boss/requests'
import type { JobStatus, TaskContext, TaskResult } from './type'
import { defineTaskHandler } from './type'
import { parseFiltering, parseGreeting, rangeMatch, rangeMatchFormat } from './utils'

function normalizeFilterText(text: string) {
  return text.toLowerCase().replace(/\s/g, '')
}

function normalizeAvatarUrl(url: string) {
  return url
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\.webp$/i, '')
    .toLowerCase()
}

function createAvatarBlacklistMatcher(blacklist: ReadonlyArray<string | RegExp>) {
  const exactSet = new Set<string>()
  const regexList: RegExp[] = []
  for (const rule of blacklist) {
    if (typeof rule === 'string') {
      exactSet.add(normalizeAvatarUrl(rule))
    } else {
      regexList.push(rule)
    }
  }
  return (avatar: string | undefined) => {
    const trimmed = avatar?.trim() ?? ''
    if (!trimmed) return true
    if (exactSet.has(normalizeAvatarUrl(trimmed))) return true
    return regexList.some((rule) => rule.test(trimmed))
  }
}

export class DependencyMissingError extends Error {
  constructor(public taskId: string) {
    super(`Task dependency missing: ${taskId}`)
  }
}

export class HelperConfigError {
  constructor(
    public key: string,
    public message?: string,
  ) {}
}

// function chatBossMessage(_ctx: LogData, _msg: string) {
//   const _d = new Date()
//   // chatMessages.value.push({
//   //   id: d.getTime(),
//   //   role: 'boss',
//   //   content: msg,
//   //   date: [getCurDay(d), getCurTime(d)],
//   //   name: ctx.jobData.brandName,
//   //   avatar: ctx.jobData.brandLogo,
//   // })
// }

function amapHandler(
  id: string,
  distance: number,
  duration: number,
  amap?: { ok: boolean; distance: number; duration: number },
): TaskResult | void {
  if (distance <= 0 && duration <= 0) {
    return
  }
  if (!amap || amap.ok === false) {
    return taskResult.skip('高德地图未初始化')
  }
  if (distance > 0 && amap.distance > distance * 1000) {
    return taskResult.skip(`${id}距离超标: ${amap.distance / 1000} 设定: ${distance}`)
  }
  if (duration > 0 && amap.duration > duration * 60) {
    return taskResult.skip(`${id}时间超标: ${amap.duration / 60} 设定: ${duration}`)
  }
}

export const taskResult = {
  skip: (reason: string, status: JobStatus = 'warn'): TaskResult => ({
    isSkip: true,
    reason,
    status,
  }),
  error: (reason: string): TaskResult => ({
    isSkip: true,
    reason,
    status: 'error',
  }),
}

export class TaskRegistry<C extends HelperContext<C, T, S>, T, S = {}> {
  SameCompanyFilter = defineTaskHandler<C, T, S>(
    '重复沟通-相同公司',
    async (ctx) => {
      if (!ctx.helper.conf.formData.sameCompanyFilter.value) {
        return
      }
      // 预加载缓存，避免投递成功后 onDelivered 时再进行 IO
      await ctx.helper.cache.has(sameCompanyKey, '')
      return {
        fn: async (_, { jobData: data }) => {
          const id = data.companyId ?? data.brand.name
          if (
            id &&
            (await ctx.helper.cache.has(
              sameCompanyKey,
              `${ctx.helper.key}:${id}`,
              ctx.helper.conf.formData.sameCompanyFilter.expire,
            ))
          ) {
            ctx.helper.statistics.todayData.value.repeat++
            return { ...taskResult.skip('相同公司已投递'), isCache: true }
          }
        },
        onDelivered: async (ctx, { jobData: data }) => {
          const id = data.companyId ?? data.brand.name
          if (!id) return
          await ctx.helper.cache.add(sameCompanyKey, `${ctx.helper.key}:${id}`)
          await ctx.helper.cache.save(
            sameCompanyKey,
            ctx.helper.conf.formData.sameCompanyFilter.expire,
          )
        },
      }
    },
    { label: '相同公司' },
  )

  SameHrFilter = defineTaskHandler<C, T, S>(
    '重复沟通-相同HR',
    async (ctx) => {
      if (!ctx.helper.conf.formData.sameHrFilter.value) {
        return
      }
      // 预加载缓存，避免投递成功后 onDelivered 时再进行 IO
      await ctx.helper.cache.has(sameHrKey, '')
      return {
        fn: async (_, { jobData: data }) => {
          const id = data.hrId ?? data.boss.name
          if (
            id &&
            (await ctx.helper.cache.has(
              sameHrKey,
              `${ctx.helper.key}:${id}`,
              ctx.helper.conf.formData.sameHrFilter.expire,
            ))
          ) {
            ctx.helper.statistics.todayData.value.repeat++
            return { ...taskResult.skip('相同hr已投递'), isCache: true }
          }
        },
        onDelivered: async (ctx, { jobData: data }) => {
          const id = data.hrId ?? data.boss.name
          if (!id) return
          await ctx.helper.cache.add(sameHrKey, `${ctx.helper.key}:${id}`)
          await ctx.helper.cache.save(sameHrKey, ctx.helper.conf.formData.sameHrFilter.expire)
        },
      }
    },
    { label: '相同HR' },
  )

  jobTitle = defineTaskHandler<C, T, S>('岗位名', (ctx) => {
    if (!ctx.helper.conf.formData.jobTitle.enable) {
      return
    }
    return async (_ctx, { jobData: data }) => {
      const text = normalizeFilterText(data.jobName)

      for (const x of ctx.helper.conf.formData.jobTitle.value) {
        const keyword = normalizeFilterText(x)
        if (!keyword) continue
        if (text.includes(keyword)) {
          if (ctx.helper.conf.formData.jobTitle.include) {
            return
          }
          return taskResult.skip(`岗位名含有排除关键词 [${x}]`)
        }
      }
      if (ctx.helper.conf.formData.jobTitle.include) {
        return taskResult.skip('岗位名不包含关键词')
      }
    }
  })

  goldHunterFilter = defineTaskHandler<C, T, S>('猎头过滤', (ctx) => {
    if (!ctx.helper.conf.formData.goldHunterFilter.value) {
      return
    }
    return async (_ctx, { jobData: data }) => {
      if (data?.boss.isHeadhunter === true) {
        return taskResult.skip('猎头过滤')
      }
    }
  })

  defaultCompanyAvatarFilter = defineTaskHandler<C, T, S>('默认头像公司过滤', (ctx) => {
    if (!ctx.helper.conf.formData.defaultCompanyAvatarFilter.value) {
      return
    }
    const isDefaultAvatar = createAvatarBlacklistMatcher(ctx.helper.defaultCompanyAvatarBlacklist)
    return async (_ctx, { jobData: data }) => {
      if (isDefaultAvatar(data?.brand?.logo)) {
        return taskResult.skip('公司使用默认头像')
      }
    }
  })

  defaultHrAvatarFilter = defineTaskHandler<C, T, S>('默认头像HR过滤', (ctx) => {
    if (!ctx.helper.conf.formData.defaultHrAvatarFilter.value) {
      return
    }
    const isDefaultAvatar = createAvatarBlacklistMatcher(ctx.helper.defaultHrAvatarBlacklist)
    return async (_ctx, { jobData: data }) => {
      if (isDefaultAvatar(data?.boss?.avatar)) {
        return taskResult.skip('HR使用默认头像')
      }
    }
  })

  company = defineTaskHandler<C, T, S>('公司名', (ctx) => {
    if (!ctx.helper.conf.formData.company.enable) return
    return async (_ctx, { jobData: data }) => {
      const text = normalizeFilterText(data.brand.name)

      for (const x of ctx.helper.conf.formData.company.value) {
        if (!x) {
          continue
        }
        const keyword = normalizeFilterText(x)
        if (!keyword) continue
        if (text.includes(keyword)) {
          if (ctx.helper.conf.formData.company.include) {
            return
          }
          return taskResult.skip(`公司名含有排除关键词 [${x}]`)
        }
      }
      if (ctx.helper.conf.formData.company.include) {
        return taskResult.skip('公司名不包含关键词')
      }
    }
  })

  salaryRange = defineTaskHandler<C, T, S>('薪资范围', (ctx) => {
    if (!ctx.helper.conf.formData.salaryRange.enable) {
      return
    }
    const arr = [
      ['元/时', ctx.helper.conf.formData.salaryRange.advancedValue.H],
      ['元/天', ctx.helper.conf.formData.salaryRange.advancedValue.D],
      ['元/月', ctx.helper.conf.formData.salaryRange.advancedValue.M],
      ['K', ctx.helper.conf.formData.salaryRange.value],
    ] as const
    return async (_ctx, { jobData: data }) => {
      const text = data.salary
      for (const key of arr) {
        if (text.includes(key[0])) {
          if (!rangeMatch(text, key[1])) {
            return taskResult.skip(
              `不匹配的薪资范围 ${text}, 预期: ${rangeMatchFormat(key[1], key[0])}`,
            )
          }
        }
      }
    }
  })

  companySizeRange = defineTaskHandler<C, T, S>('公司规模', (ctx) => {
    if (!ctx.helper.conf.formData.companySizeRange.enable) {
      return
    }
    return async (ctx, { jobData: data }) => {
      const text = data.brand.scale
      if (!rangeMatch(text, ctx.helper.conf.formData.companySizeRange.value)) {
        return taskResult.skip(
          `不匹配的公司规模 ${text}, 预期: ${rangeMatchFormat(
            ctx.helper.conf.formData.companySizeRange.value,
            '人',
          )}`,
        )
      }
    }
  })
  jobContent = defineTaskHandler<C, T, S>('工作内容', (ctx) => {
    if (!ctx.helper.conf.formData.jobContent.enable) {
      return
    }
    return async (ctx, { jobData }) => {
      const content = normalizeFilterText(jobData.jobDescription)
      for (const x of ctx.helper.conf.formData.jobContent.value) {
        if (!x) {
          continue
        }
        const keyword = normalizeFilterText(x)
        if (!keyword) continue
        // 关键词按字面量匹配，转义正则元字符，避免 C++、[急聘] 这类关键词让 RegExp 抛错或误匹配
        const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const re = new RegExp(`(?<!(不|无).{0,5})${escaped}(?!系统|软件|工具|服务)`)
        if (content != null && re.test(content)) {
          if (ctx.helper.conf.formData.jobContent.include) {
            return
          }
          return taskResult.skip(`工作内容含有排除关键词 [${x}]`)
        }
      }
      if (ctx.helper.conf.formData.jobContent.include) {
        return taskResult.skip('工作内容中不包含关键词')
      }
    }
  })

  hrPosition = defineTaskHandler<C, T, S>('Hr职位', (ctx) => {
    if (!ctx.helper.conf.formData.hrPosition.enable) {
      return
    }
    return async (_, { jobData }) => {
      const content = jobData.boss.title
      const normalizedContent = content == null ? content : normalizeFilterText(content)
      for (const x of ctx.helper.conf.formData.hrPosition.value) {
        if (!x) {
          continue
        }
        const keyword = normalizeFilterText(x)
        if (!keyword) continue
        if (normalizedContent != null && normalizedContent === keyword) {
          if (ctx.helper.conf.formData.hrPosition.include) {
            return
          }
          return taskResult.skip(`Hr职位在黑名单中: ${content}`)
        }
      }
      if (ctx.helper.conf.formData.hrPosition.include) {
        return taskResult.skip(`Hr职位不在白名单中: ${content}`)
      }
    }
  })

  jobAddress = defineTaskHandler<C, T, S>('工作地址', (ctx) => {
    if (!ctx.helper.conf.formData.jobAddress.enable) {
      return
    }
    return async (_, { jobData }) => {
      const content = normalizeFilterText(jobData.address ?? '')
      for (const x of ctx.helper.conf.formData.jobAddress.value) {
        if (!x) {
          continue
        }
        const keyword = normalizeFilterText(x)
        if (!keyword) continue
        if (content.includes(keyword)) {
          if (ctx.helper.conf.formData.jobAddress.include) {
            return
          }
          return taskResult.skip(`工作地址含有排除关键词 [${x}]`)
        }
      }
      if (ctx.helper.conf.formData.jobAddress.include) {
        return taskResult.skip(`工作地址不包含关键词: ${content}`)
      }
    }
  })

  jobFriendStatus = defineTaskHandler<C, T, S>('好友状态', (ctx) => {
    if (!ctx.helper.conf.formData.friendStatus.value) {
      return
    }
    return async (_, { jobData }) => {
      if (jobData.boss?.isFriend === true) {
        return taskResult.skip('已经是好友了')
      }
    }
  })

  aiFiltering = defineTaskHandler<C, T, S>(
    'AI筛选',
    (ctx) => {
      const aiConf = ctx.helper.conf.formData.aiFiltering
      if (!aiConf.enable) {
        return
      }
      const promptPreset = ctx.helper.prompts.getFilteringPrompt(aiConf.promptId)
      if (
        !ctx.helper.chatModel.createAgent(aiConf.model, promptPreset.prompt, 'filtering', {
          json: true,
        })
      ) {
        throw new HelperConfigError('aiFiltering.model', 'AI筛选模型未配置')
      }
      return {
        timeout: Math.max(120_000, ctx.helper.chatModel.getTimeout('filtering') + 30_000),
        fn: async (ctx, data) => {
          const content = await ctx.helper.chatModel.chat('filtering', data).then((r) => r.text)
          const { message, rating } = parseFiltering(content)
          if (rating < (promptPreset.score ?? 10)) {
            return taskResult.skip(message)
          }
        },
      }
    },
    {
      state: 'ai',
      stateMsg: 'AI筛选中',
    },
  )

  activityFilter = defineTaskHandler<C, T, S>('活跃度过滤', (ctx) => {
    if (!ctx.helper.conf.formData.activityFilter.value) {
      return
    }
    return async (_, { jobData }) => {
      const activeText = jobData.activeTimeStr
      const activeTime = jobData.activeTime

      if (!activeText && !activeTime) {
        ctx.helper.statistics.todayData.value.activityFilter++
        return taskResult.skip(`无活跃内容,如果全失败请反馈`)
      } else if (!activeText && activeTime) {
        if (ctx.now.getTime() - activeTime >= 7 * 24 * 60 * 60 * 1000) {
          ctx.helper.statistics.todayData.value.activityFilter++
          return taskResult.skip(`不活跃 [${new Date(activeTime).toLocaleString()}]`)
        }
      } else if (!activeText) {
        ctx.helper.statistics.todayData.value.activityFilter++
        return taskResult.skip(`无活跃信息,如果全失败请反馈`)
      } else if (activeText.includes('月') || activeText.includes('年')) {
        ctx.helper.statistics.todayData.value.activityFilter++
        return taskResult.skip(`不活跃, [${activeText}]`)
      }
    }
  })

  customGreeting = defineTaskHandler<C, T, S>(
    '打招呼',
    (ctx) => {
      if (!ctx.helper.conf.formData.customGreeting.enable) {
        return
      }
      return async (ctx, data) => {
        // if (ctx.bossData == null) {
        //   const bossData = await requestBossData(ctx.jobData.card!)
        //   ctx.bossData = bossData
        // }
        let msg = ctx.helper.conf.formData.customGreeting.value
        if (ctx.helper.conf.formData.greetingVariable.value) {
          if (Array.isArray(msg)) {
            msg = msg.map((item) => {
              if (item.type === 'text') {
                return {
                  ...item,
                  content: renderTemplate(item.content, data),
                }
              } else {
                return item
              }
            })
          } else {
            msg = renderTemplate(msg, data)
          }
        }

        // ctx.message = msg

        // const buf = new Message({
        //   form_uid: uid.toString(),
        //   to_uid: ctx.bossData.data.bossId.toString(),
        //   to_name: ctx.bossData.data.encryptBossId, // encryptUserId
        //   friend_source: ctx.bossData.data.bossSource,
        //   content: msg,
        // })

        // await buf.send()

        await ctx.helper.sendMessage?.(data, msg)
      }
    },
    { label: '自定义招呼语' },
  )

  aiGreetingGenerate = defineTaskHandler<C, T, S>(
    'AI招呼语生成',
    (ctx) => {
      const aiConf = ctx.helper.conf.formData.aiGreeting
      if (!aiConf.enable) {
        return
      }
      const promptPreset = ctx.helper.prompts.getGreetingPrompt(aiConf.promptId)
      const isJson = promptPreset.json === true
      if (
        !ctx.helper.chatModel.createAgent(aiConf.model, promptPreset.prompt, 'greetings', {
          json: isJson,
        })
      ) {
        throw new HelperConfigError('aiGreeting.model', 'AI招呼模型未配置')
      }
      return {
        timeout: Math.max(120_000, ctx.helper.chatModel.getTimeout('greetings') + 30_000),
        fn: async (ctx, data) => {
          delete data.state.aiGreeting
          const content = await ctx.helper.chatModel.chat('greetings', data).then((r) => r.text)
          data.state.aiGreeting = parseGreeting(content, isJson)
          if (data.state.aiGreeting.error?.trim()) {
            return {
              ...taskResult.skip(data.state.aiGreeting.error),
              msg: 'AI招呼语过滤',
            }
          }
        },
      }
    },
    { label: 'AI招呼语生成', state: 'ai', stateMsg: '生成招呼语中' },
  )

  aiGreeting = defineTaskHandler<C, T, S>(
    '打招呼',
    (ctx) => {
      const aiConf = ctx.helper.conf.formData.aiGreeting
      if (!aiConf.enable) return
      const promptPreset = ctx.helper.prompts.getGreetingPrompt(aiConf.promptId)
      return async (ctx, data) => {
        const result = data.state.aiGreeting
        if (!result) throw new Error('AI招呼语尚未生成')
        if (result.error?.trim()) {
          return { ...taskResult.skip(result.error), msg: 'AI招呼语过滤' }
        }
        if (!result.greeting.trim()) throw new Error('AI招呼语为空')
        if (promptPreset.json) {
          await ctx.helper.sendMessage?.(data, [
            ...(promptPreset.beforeImages ?? []).map((image) => ({
              type: 'image' as const,
              image,
            })),
            { type: 'text', content: result.greeting },
            ...(promptPreset.afterImages ?? []).map((image) => ({
              type: 'image' as const,
              image,
            })),
          ])
        } else {
          await ctx.helper.sendMessage?.(data, result.greeting)
        }
      }
    },
    { label: 'AI招呼语', deps: ['AI招呼语生成'] },
  )

  amap = defineTaskHandler<C, T, S>('高德地图', (ctx) => {
    if (!ctx.helper.conf.formData.amap.enable) {
      return
    }
    return async (ctx, { jobData, state }) => {
      state.amap ??= {}

      if (!jobData.address) {
        return taskResult.skip('地址信息为空')
      }
      state.amap.geocode = await amapGeocode(jobData.address) // TODO: 直接使用经纬度
      if (!state.amap.geocode?.location) {
        return taskResult.skip('未获取到地址经纬度')
      }
      state.amap.distance = await amapDistance(
        state.amap.geocode.location,
        state.amap.geocode.city || state.amap.geocode.province || state.amap.geocode.citycode,
      )

      if (state.amap == null || state.amap.distance == null) {
        return taskResult.skip('api数据异常')
      }
      return [
        amapHandler(
          '直线',
          ctx.helper.conf.formData.amap.straightDistance,
          0,
          state.amap.distance.straight,
        ),
        amapHandler(
          '驾车',
          ctx.helper.conf.formData.amap.drivingDistance,
          ctx.helper.conf.formData.amap.drivingDuration,
          state.amap.distance.driving,
        ),
        amapHandler(
          '步行',
          ctx.helper.conf.formData.amap.walkingDistance,
          ctx.helper.conf.formData.amap.walkingDuration,
          state.amap.distance.walking,
        ),
        amapHandler(
          '公交/地铁',
          ctx.helper.conf.formData.amap.transitDistance,
          ctx.helper.conf.formData.amap.transitDuration,
          state.amap.distance.transit,
        ),
      ]
    }
  })
}
