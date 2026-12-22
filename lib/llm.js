/**
 * 用 DSH 自己的模型服务（ctx.llm）跑一次文本生成。
 * 只依赖宿主注入的 ctx，不绑定列表 / 面板之外的界面。
 */
function service(ctx, name) {
  try {
    const v = typeof ctx.get === 'function' ? ctx.get(name) : undefined
    return v ?? ctx[name]
  } catch {
    return undefined
  }
}

/** 当前会话默认模型，例如 "provider/model" */
export function defaultRoute(ctx) {
  try {
    const dm = service(ctx, 'agentDefaultModel')
    const sel = dm && typeof dm.currentSelection === 'function' ? dm.currentSelection() : null
    if (sel && sel.provider && sel.model) return `${sel.provider}/${sel.model}`
  } catch { }
  return ''
}

/** 所有可用模型路由：[{ route, name }] */
export async function listModels(ctx) {
  const llm = service(ctx, 'llm')
  const out = []
  if (!llm || typeof llm.listProviders !== 'function') return out
  for (const p of llm.listProviders() || []) {
    const pid = p && (p.id || p.provider)
    if (!pid) continue
    let models = []
    try { models = await llm.listModels(pid) } catch { continue }
    for (const m of models || []) {
      if (m && m.id) out.push({ route: `${pid}/${m.id}`, name: m.name || m.id })
    }
  }
  return out
}

/** 选一个模型路由：设置 / 当前默认，否则挑一个 flash，再否则第一个。 */
export async function resolveRoute(ctx) {
  let route = defaultRoute(ctx)
  if (!route) {
    const models = await listModels(ctx)
    route = (models.find((m) => /flash/i.test(m.route)) || models[0] || {}).route || ''
  }
  const i = route.indexOf('/')
  if (i <= 0) throw new Error('没有可用的模型：先在 DSH 里配置模型')
  return { provider: route.slice(0, i), model: route.slice(i + 1), route }
}

/**
 * 让模型回答一段纯文本 prompt。
 * @returns {Promise<{ text: string, route: string }>}
 */
export async function askModel(ctx, prompt, { maxTokens = 6000, signal } = {}) {
  const llm = service(ctx, 'llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('DSH 的模型服务不可用')
  const { provider, model, route } = await resolveRoute(ctx)
  let out = ''
  let finish = ''
  for await (const chunk of llm.stream({
    provider,
    model,
    maxTokens,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    ...(signal ? { signal } : {})
  })) {
    if (!chunk) continue
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') out += chunk.text
    else if (chunk.type === 'block-end' && chunk.block && chunk.block.type === 'text' && out === '' && typeof chunk.block.text === 'string') out = chunk.block.text
    else if (chunk.type === 'finish') {
      const kind = chunk.reason && chunk.reason.kind
      finish = kind || ''
      if (kind === 'error' || kind === 'aborted') {
        const f = chunk.reason.failure
        throw new Error(`模型（${route}）出错：${(f && (f.message || f.code)) || kind}`)
      }
    }
  }
  return { text: out, route, provider, finish }
}
