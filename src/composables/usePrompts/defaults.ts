import type { Prompt } from '@/types/formData'
import { jsonClone } from '@/utils/deepmerge'

import type {
  AiPromptKind,
  FilteringPromptPreset,
  GreetingPromptPreset,
  PromptStore,
  ReplyPromptPreset,
} from './type'

export const DEFAULT_PROMPT_ID = 'default'
export const DEFAULT_PROMPT_NAME = '默认'

export const GREETING_JSON_TEMPLATE = `interface GreetingResult {
  greeting: string // 要发送的招呼语；拒绝发送时可省略
  reason?: string // 生成或拒绝的原因，可选
  abilities?: string[] // 分析出的能力列表，可选
  error?: string // 非空时拒绝发送，停止当前岗位投递及后续处理
}`

export const DEFAULT_GREETING_PROMPT: Prompt = [
  {
    role: 'system',
    content: `## 角色
  求职小能手

  ## input：
  1 **求职者信息**
  \`\`\`
  1. ....
  2. ....
  3. ....
  \`\`\`

  ## outputformat
  招呼语字符串，无书信格式和前缀，和聊天开场白一样的介绍求职者`,
  },
  {
    role: 'user',
    content: `### 待处理的岗位信息:\`\`\`
  <岗位信息>
  岗位名:{{ jobData.jobName }}   薪资: {{ jobData.salary }}
  学历要求: {{ jobData.degreeName }}
  技能要求: {{ jobData.skills }}
  岗位标签:{{ jobData.jobLabels }}
    <岗位描述>
    {{ jobData.jobDescription }}
    <岗位描述/>
  </岗位信息>
  \`\`\``,
  },
]

export const DEFAULT_FILTERING_PROMPT: Prompt = [
  {
    role: 'system',
    content: `## 角色
  求职评委

  最终返回下面格式的JSON字符串,不要有任何其他字符

  interface aiFilteringItem {
    reason: string; // 扣分或加分的理由
    score: number ; // 分数变化 正整数 不需要+-正负符号
  }

  interface aiFiltering {
    negative: aiFilteringItem[]; // 扣分项
    positive: aiFilteringItem[] ; // 加分项
  }

  ## 求职者需求
  - 加分: 双休,早九晚五,新技术,机会多,年轻人多 每个加分项 10分
  - 扣分: 需要上门,福利少,需要和客户交流,需要推销 每个扣分项 10分
  `,
  },
  {
    role: 'user',
    content: `## 待处理的岗位信息:
  <岗位信息>
  岗位名:{{ jobData.jobName }}   薪资: {{ jobData.salary }}
  学历要求: {{ jobData.degreeName }}    工作经验要求: {{ jobData.experienceName }}
  福利列表: {{ jobData.welfareList }}
  技能要求: {{ jobData.skills }}
  岗位标签:{{ jobData.jobLabels }}
    <岗位描述>
    {{ jobData.jobDescription }}
    <岗位描述/>
  </岗位信息>`,
  },
]

export const DEFAULT_REPLY_PROMPT: Prompt = [{ role: 'user', content: '帮我写一个回复的提示' }]

export function createExamplePrompt(kind: AiPromptKind, json = false): Prompt {
  if (kind === 'aiFiltering') return jsonClone(DEFAULT_FILTERING_PROMPT)
  if (kind === 'aiReply') return jsonClone(DEFAULT_REPLY_PROMPT)
  const prompt = jsonClone(DEFAULT_GREETING_PROMPT)
  if (json && prompt[0]) {
    prompt[0].content += `\n\n## 输出格式（覆盖前面的 outputformat）\n仅输出 JSON 对象，不要 Markdown 或其他文字，字段遵循：\n${GREETING_JSON_TEMPLATE}\n成功示例：{"greeting":"您好，我具备相关开发经验，希望进一步交流。","reason":"岗位与求职者经历匹配","abilities":["TypeScript","Vue"]}\n拒绝示例：{"error":"岗位要求与求职者经历不符","reason":"缺少岗位必需的能力"}\n只根据真实求职者信息分析，不能虚构能力。成功时省略 error；不适合投递时返回非空 error。`
  }
  return prompt
}

export function createDefaultGreetingPreset(
  id = DEFAULT_PROMPT_ID,
  name = DEFAULT_PROMPT_NAME,
): GreetingPromptPreset {
  return {
    id,
    name,
    prompt: jsonClone(DEFAULT_GREETING_PROMPT),
    json: false,
    beforeImages: [],
    afterImages: [],
  }
}

export function createDefaultFilteringPreset(
  id = DEFAULT_PROMPT_ID,
  name = DEFAULT_PROMPT_NAME,
): FilteringPromptPreset {
  return {
    id,
    name,
    prompt: jsonClone(DEFAULT_FILTERING_PROMPT),
    score: 10,
  }
}

export function createDefaultReplyPreset(
  id = DEFAULT_PROMPT_ID,
  name = DEFAULT_PROMPT_NAME,
): ReplyPromptPreset {
  return {
    id,
    name,
    prompt: jsonClone(DEFAULT_REPLY_PROMPT),
  }
}

export function createDefaultPromptStore(): PromptStore {
  return {
    aiGreeting: [createDefaultGreetingPreset()],
    aiFiltering: [createDefaultFilteringPreset()],
    aiReply: [createDefaultReplyPreset()],
  }
}
