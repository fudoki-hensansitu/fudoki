import { BACKGROUND_DARK, BACKGROUND_LIGHT } from '../tokens'

export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]
export const THEME_KEY = 'theme'
export const THEME_EVENT = 'fudoki:theme'

export const DEFAULT_THEME: Theme = 'light'

export const themeColorMeta = (theme: Theme) =>
  theme === 'system'
    ? `<meta name="theme-color" content="${BACKGROUND_LIGHT}" media="(prefers-color-scheme: light)">\n<meta name="theme-color" content="${BACKGROUND_DARK}" media="(prefers-color-scheme: dark)">`
    : `<meta name="theme-color" content="${theme === 'dark' ? BACKGROUND_DARK : BACKGROUND_LIGHT}">`

export const THEME_SCRIPT = [
  '(function(){var d=document,r=d.documentElement,t;',
  `try{t=localStorage.getItem('${THEME_KEY}');var m=/(?:^|;\\s*)${THEME_KEY}=(system|light|dark)(?:;|$)/.exec(d.cookie);if(m){if(!t){t=m[1];localStorage.setItem('${THEME_KEY}',t)}d.cookie='${THEME_KEY}=; path=/; max-age=0'}}catch(e){}`,
  `if(t!=='system'&&t!=='dark')t='${DEFAULT_THEME}';if(t!=='system')r.dataset.theme=t;r.dataset.themeChoice=t;`,
  `if(t!=='${DEFAULT_THEME}')d.addEventListener('DOMContentLoaded',function(){d.querySelectorAll('meta[name="theme-color"]').forEach(function(x){x.remove()});d.head.insertAdjacentHTML('beforeend',t==='dark'?${JSON.stringify(themeColorMeta('dark'))}:${JSON.stringify(themeColorMeta('system'))})})`,
  '})()',
].join('')

export const currentTheme = (): Theme => {
  const t = document.documentElement.dataset.themeChoice
  return (THEMES as readonly string[]).includes(t ?? '') ? (t as Theme) : DEFAULT_THEME
}

export const isDark = () => {
  const t = document.documentElement.dataset.theme
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
  root.dataset.themeChoice = theme
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove())
  document.head.insertAdjacentHTML('beforeend', themeColorMeta(theme))
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {}
  window.dispatchEvent(new Event(THEME_EVENT))
}
