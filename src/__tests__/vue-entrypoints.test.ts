import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../utils/authentification.ts', () => ({
  default: class {
    async signIn() {}
  },
}))

import Home from '../pages/Home.vue'
import Main from '../pages/Main.vue'
import PlanBalance from '../components/PlanBalance.vue'

describe('popup entry views', () => {
  it('shows the optional CPA bonus without changing the free balance', async () => {
    const plan = {
      plan_slug: 'free', onboarding_required: false, limit_bytes: 2_000_000_000, used_bytes: 0,
      reward_offer: { extra_bytes: 1_000_000_000, duration_days: 7 },
    }
    const wrapper = mount(PlanBalance, { props: { plan } })
    try {
      expect(wrapper.get('.reward-offer').text()).toContain('Get 1 GB extra for your VPN')
      expect(wrapper.get('progress').attributes('max')).toBe('2000000000')
      expect(wrapper.emitted('reward')).toBeUndefined()
      await wrapper.get('.reward-offer button').trigger('click')
      expect(wrapper.emitted('reward')).toHaveLength(1)
      await wrapper.setProps({ plan: { ...plan, plan_slug: 'paid' } })
      expect(wrapper.find('.reward-offer').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('renders the anonymous sign-in surface', () => {
    const wrapper = shallowMount(Home, {
      global: { provide: { app_name: 'MidoriVPN' } },
    })

    expect(wrapper.get('button').text()).toContain('Sign in to Midori VPN')
    expect(wrapper.get('[role="alert"]').text()).toBe('')
  })

  it('renders the authenticated server and connection controls', async () => {
    const wrapper = shallowMount(Main, {
      global: { plugins: [createPinia()], provide: { app_name: 'MidoriVPN' } },
    })
    await flushPromises()

    expect(wrapper.findComponent({ name: 'VSelect' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'VSwitch' }).exists()).toBe(true)
  })
})

describe('popup and panel session updates', () => {
  it('keeps the startup view until the active site is known and shows the balance while it loads', async () => {
    const { default: App } = await import('../App.vue')
    let replyWithTab!: (tabs: unknown[]) => void
    let replyWithPlan!: (response: unknown) => void
    vi.stubGlobal('chrome', {
      runtime: {
        sendMessage: ({ type }: { type: string }, callback: (response: unknown) => void) => {
          if (type === 'getProxyPlan') replyWithPlan = callback
          else callback({ success: true, data: { signedIn: true, status: { enabled: false, phase: 'off' } } })
        },
      },
      tabs: { query: (_query: unknown, callback: typeof replyWithTab) => { replyWithTab = callback } },
    })
    const wrapper = mount(App, { attachTo: document.body, global: { plugins: [createPinia()] } })
    try {
      expect(wrapper.attributes('aria-busy')).toBe('true')
      await flushPromises()
      expect(wrapper.get('.startup').isVisible()).toBe(true)
      expect(wrapper.get('main').isVisible()).toBe(false)

      replyWithTab([{ id: 42, incognito: false, url: 'https://example.test' }])
      await wrapper.vm.$nextTick()
      expect(wrapper.attributes('aria-busy')).toBe('false')
      expect(wrapper.get('.site-domain').text()).toBe('example.test')
      expect(wrapper.get('.data-plan .balance-track').isVisible()).toBe(true)

      replyWithPlan({ success: true, data: { plan_slug: 'free', limit_bytes: 2_000, used_bytes: 500 } })
      await flushPromises()
      expect(wrapper.get('.data-plan progress').attributes('value')).toBe('500')
      expect(wrapper.find('.balance-track').exists()).toBe(false)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('refreshes the view on session changes without asking for session or catalog on visual state events', async () => {
    const { default: App } = await import('../App.vue')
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
      expect(reply.mock.calls.map(([message]) => message.type)).toEqual(['getViewSession'])
      onChanged({ store: { newValue: { state: true } }, server: { newValue: { active: null } } }, 'local')
      onChanged({ midori_proxy_failover_v1: { newValue: { enabled: true, phase: 'retrying' } } }, 'local')
      await flushPromises()
      expect(reply).toHaveBeenCalledTimes(1)
      onChanged({ midori_auth_session_v1: { oldValue: 'old', newValue: 'new' } }, 'local')
      await flushPromises()
      expect(reply.mock.calls.map(([message]) => message.type))
        .toEqual(['getViewSession', 'getViewSession'])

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
