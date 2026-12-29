import { useSyncExternalStore } from 'react'
import { messages } from './messages'

export const languages = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', 'en-US': 'English' }
type Locale = keyof typeof languages
type Message = keyof typeof messages
const key = 'zhiyu.language'
const valid = (value: string | null): value is Locale => !!value && Object.hasOwn(languages, value)
const listeners = new Set<() => void>()
export let locale: Locale = 'zh-CN'
try {
  const saved = localStorage.getItem(key)
  if (valid(saved)) locale = saved
} catch {
  // The selection can still be changed for this session.
}
document.documentElement.lang = locale

export function setLanguage(value: string) {
  if (!valid(value) || value === locale) return
  locale = value
  document.documentElement.lang = value
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage may be unavailable.
  }
  listeners.forEach((notify) => notify())
}
function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => listeners.delete(notify)
}
export function useLanguage() {
  return useSyncExternalStore(subscribe, () => locale)
}

export function tr(source: Message, ...values: (string | number)[]): string {
  if (locale === 'en-US' && source === '{0} 页' && values[0] === 1) return '1 page'
  const text = locale === 'zh-CN' ? source : messages[source][locale === 'zh-TW' ? 0 : 1]
  return values.length ? text.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)])) : text
}

// Server messages and release notes can be newer than the installed dictionary.
export function translateMessage(text?: string) {
  return text && Object.hasOwn(messages, text) ? tr(text as Message) : text || ''
}
