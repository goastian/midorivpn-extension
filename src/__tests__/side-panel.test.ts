import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('side-panel compatibility', () => {
  it('uses a dedicated entry in both browsers without replacing the popup', () => {
    const chrome = JSON.parse(source('manifest/chrome.json'))
    const firefox = JSON.parse(source('manifest/firefox.json'))
    expect(chrome.side_panel.default_path).toBe('panel.html')
    expect(chrome.permissions).toContain('sidePanel')
    expect(firefox.manifest_version).toBe(2)
    expect(firefox.browser_action.default_icon[16]).toBe('icons/icon16.png')
    expect(firefox.sidebar_action.default_panel).toBe('panel.html')
    expect(firefox.browser_specific_settings.gecko.strict_min_version).toBe('140.0')
    expect(firefox.browser_specific_settings.gecko.data_collection_permissions.required).toEqual([
      'authenticationInfo', 'personallyIdentifyingInfo', 'browsingActivity',
    ])
    expect(source('public/panel.html')).toContain('data-surface="panel"')
    expect(source('public/index.html')).not.toContain('data-surface="panel"')
    expect(source('webpack.config.js')).toMatch(/filename:\s*'panel\.html',\s*chunks:\s*\['popup'\]/)
    expect(source('webpack.config.js')).toContain("filename: 'popup.html'")
  })
})
