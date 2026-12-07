import { flushPromises, shallowMount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../utils/authentification.ts', () => ({
  default: class {
    async signIn() {}
  },
}))

import Home from '../pages/Home.vue'
import Main from '../pages/Main.vue'

describe('popup entry views', () => {
  it('renders the anonymous sign-in surface', () => {
    const wrapper = shallowMount(Home, {
      global: { provide: { app_name: 'MidoriVPN' } },
    })

    expect(wrapper.get('button').text()).toContain('Sign in to Midori VPN')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('renders the authenticated server and connection controls', async () => {
    const wrapper = shallowMount(Main, {
      global: { provide: { app_name: 'MidoriVPN' } },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Virtual Location')
    expect(wrapper.text()).toContain('Midori VPN Desktop')
  })
})

describe('popup and panel session updates', () => {
  it('refreshes the view on session changes without asking for session or catalog on visual state events', async () => {
    const { default: App } = await import('../App.vue')
    const { createPinia } = await import('pinia')
    let onChanged!: (changes: Record<string, unknown>, area: string) => void
    const reply = vi.fn((message: { type: string }, callback: (result: unknown) => void) => {
      const data = message.type === 'getViewSession'
        ? { signedIn: true, status: { enabled: true, phase: 'connected' } }
        : { servers: [], meta: { source: 'network' } }
      callback({ success: true, data })
    })
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: reply },
      storage: {
        onChanged: {
          addListener: (listener: typeof onChanged) => { onChanged = listener },
          removeListener: vi.fn(),
        },
      },
    })
    const wrapper = shallowMount(App, { global: { plugins: [createPinia()] } })
    try {
      await flushPromises()
      expect(reply.mock.calls.map(([message]) => message.type)).toEqual(['getViewSession', 'loadServers'])
      onChanged({ store: { newValue: { state: true } }, server: { newValue: { active: null } } }, 'local')
      onChanged({ midori_proxy_failover_v1: { newValue: { enabled: true, phase: 'retrying' } } }, 'local')
      await flushPromises()
      expect(reply).toHaveBeenCalledTimes(2)
      onChanged({ midori_auth_session_v1: { oldValue: 'old', newValue: 'new' } }, 'local')
      await flushPromises()
      expect(reply.mock.calls.map(([message]) => message.type))
        .toEqual(['getViewSession', 'loadServers', 'getViewSession', 'loadServers'])

      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      await wrapper.vm.$nextTick()
      expect(wrapper.classes()).toContain('is-hidden')
    } finally {
      wrapper.unmount()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })
})
