/**
 * 浏览器半侧冒烟测试：node test/panel.mjs
 * 不渲染 React 组件，只验证 bundle 能加载、注册到左侧栏与主面板、图标能画出来。
 */
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const url = (rel) => pathToFileURL(path.join(HERE, '..', rel)).href

let pass = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name) }
  else { console.error('  ✗ ' + name + (extra ? ' — ' + extra : '')); process.exitCode = 1 }
}

let definition = null
globalThis.window = { __ModuleLoader__: { load(d) { definition = d } } }
globalThis.document = {
  head: { appendChild(el) { el.parentNode = this } },
  getElementById() { return null },
  createElement() {
    return { textContent: '', setAttribute() { }, parentNode: null }
  }
}

console.log('\n[1] bundle 加载')
await import(url('lib/client.js'))
ok('调用了 __ModuleLoader__.load', !!definition)
ok('id 是包名', definition && definition.id === 'dsh-auto-answer')

const fakeReact = {
  createElement(type, props) { return { type, props } },
  useCallback(fn) { return fn },
  useEffect() { },
  useRef(v) { return { current: v } },
  useState(v) { return [v, function () { }] }
}
const mod = definition.factory(function (name) {
  if (name === 'react') return fakeReact
  throw new Error('unexpected require: ' + name)
})
ok('导出 apply', typeof mod.apply === 'function')
ok('注入了 slots', Array.isArray(mod.inject) && mod.inject.includes('slots'))

console.log('\n[2] 槽位注册')
const registrations = []
const effects = []
const ctx = {
  effect(fn, label) {
    const d = fn()
    effects.push({ label, d })
    return d
  },
  locale: {
    register(ns, locale, dict) {
      ok('注册 locale ' + locale + ' 字典', ns === 'dsh-auto-answer' && !!dict['sidebar.title'])
      return function () { }
    },
    bind() { return function (key) { return key === 'sidebar.title' ? '自应答' : key } }
  },
  slots: {
    inject(name, cb) { cb() },
    register(options, Component) { registrations.push({ options, Component }); return function () { } }
  }
}
mod.apply(ctx)

const main = registrations.find((r) => r.options.name === 'main')
const side = registrations.find((r) => r.options.name === 'sidebar.panellist')
ok('注册了 main 面板', !!main && main.options.key === 'dsh-auto-answer')
ok('main 拿到了组件', main && typeof main.Component === 'function')
ok('注册了左侧栏按钮', !!side && side.options.id === 'dsh-auto-answer')
ok('左侧栏按钮指向同一个面板 id', side && main && side.options.id === main.options.key)
ok('侧栏按钮有顺序', side && Number.isFinite(side.options.order))
ok('侧栏按钮 label 可调用', side && typeof side.options.label === 'function' && side.options.label() === '自应答')
const icon = side.Component({ size: 20 })
ok('图标是 svg', icon && icon.type === 'svg' && icon.props.width === 20 && icon.props.height === 20)
ok('图标不含文字元素', !(icon.props.children || []).some((c) => c && c.type === 'text'))
ok('样式 effect 已执行', effects.some((e) => /styles/.test(e.label)))
ok('组件带测试导出', !!mod.__test && typeof mod.__test.Panel === 'function')

console.log(`\n通过 ${pass} 项`)
