import { Languages } from 'lucide-react'
import { languages, locale, setLanguage, tr } from './i18n'

export function LanguageSelect() {
  return (
    <span className="languageSelect">
      <Languages size={16} aria-hidden="true" />
      <select
        aria-label={tr('界面语言')}
        value={locale}
        onChange={(event) => setLanguage(event.target.value)}
      >
        {Object.entries(languages).map(([code, label]) => (
          <option key={code} value={code} lang={code}>
            {label}
          </option>
        ))}
      </select>
    </span>
  )
}
