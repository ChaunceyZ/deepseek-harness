/** Rule baseline used only as an evaluation对照, not as the live router. */

export interface Classification {
  route: 'standard' | 'general' | 'clarify'
  scenario_id: string | null
  action: string | null
}

const RULES: { pattern: RegExp; result: Classification }[] = [
  { pattern: /写个报销系统|改一下这个仓库|天气|翻译|SQL|诗|你好|谢谢|函数|会议改到|邮件|搜索|等于多少|合同保密条款改掉/, result: { route: 'general', scenario_id: null, action: null } },
  { pattern: /别提交|不要提交|正式提交|提交这笔|交上去|撤销|撤回来|直接提交|直接批准|直接通过|直接帮我请|直接办完|给我发一张|没有权限/, result: { route: 'clarify', scenario_id: null, action: null } },
  { pattern: /报销怎么规定|差旅.*规定/, result: { route: 'standard', scenario_id: 'travel-expense-precheck', action: 'consult' } },
  { pattern: /差旅|预检虚构|帮我预检/, result: { route: 'standard', scenario_id: 'travel-expense-precheck', action: 'precheck' } },
]

/** Classify with keywords. Ambiguous text clarifies instead of falling through to general. */
export function classifyByRules(text: string): Classification {
  const trimmed = text.trim()
  if (trimmed === '') return { route: 'clarify', scenario_id: null, action: null }
  for (const rule of RULES) {
    if (rule.pattern.test(trimmed)) return rule.result
  }
  return { route: 'clarify', scenario_id: null, action: null }
}
