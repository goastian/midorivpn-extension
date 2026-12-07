import { createPinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Select from '../components/Select.vue';
import Main from '../pages/Main.vue';
import SiteRules from '../components/SiteRules.vue';
import useVpnStore from '../stores/useVpnStore';

afterEach(() => vi.unstubAllGlobals());

describe('proxy routing controls', () => {
  it('opens the picker, focuses search and keeps the effective server separate from preference', async () => {
    const pinia = createPinia();
    const vpn = useVpnStore(pinia);
    vpn.applyFailoverStatus({
      enabled: true, phase: 'connected', selectionMode: 'automatic', preferredCountry: 'PT',
      activeServer: { id: 'pt-1', name: 'Lisbon 1', country_code: 'PT' },
    });
    vi.spyOn(vpn, 'loadServers').mockResolvedValue(undefined);
    const wrapper = mount(Select, { attachTo: document.body, global: { plugins: [pinia] } });
    try {
      const trigger = wrapper.get('button[aria-controls="location-picker"]');
      expect(trigger.text()).toContain('Portugal · Lisbon 1');
      expect(trigger.attributes('aria-label')).toContain('Effective location');
      expect(wrapper.get('[role="status"]').text()).toContain('Portugal · Lisbon 1');
      expect(wrapper.find('#location-search').exists()).toBe(false);
      await trigger.trigger('click');
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('location-search'));
      await wrapper.get('#location-search').trigger('keydown', { key: 'Escape' });
      expect(document.activeElement).toBe(trigger.element);
      expect(trigger.attributes('aria-expanded')).toBe('false');
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps the connection and location controls on the home view and opens startup settings from the account menu', async () => {
    vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn((_message, callback) => {
      callback({ success: true, data: {} });
    }) } });
    const wrapper = mount(Main, { attachTo: document.body, global: { plugins: [createPinia()] } });
    try {
      expect(wrapper.get('button[aria-label="Connect"]').exists()).toBe(true);
      expect(wrapper.get('button[aria-controls="location-picker"]').exists()).toBe(true);
      expect(wrapper.find('#browser-startup').exists()).toBe(false);
      const account = wrapper.get('button[aria-label="Account and settings"]');
      await account.trigger('click');
      await vi.waitFor(() => expect(wrapper.text()).toContain('Browser settings'));
      const settings = wrapper.findAll('button').find((button) => button.text() === 'Browser settings');
      await settings.trigger('click');
      expect(wrapper.get('#browser-startup').element.value).toBe('resume');
      await wrapper.get('#browser-startup').trigger('keydown', { key: 'Escape' });
      expect(wrapper.find('#browser-startup').exists()).toBe(false);
      expect(document.activeElement).toBe(account.element);
    } finally {
      wrapper.unmount();
    }
  });

  it('excludes the active domain and restores its proxy route using the same button', async () => {
    vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn((message, callback) => {
      const exclusions = message.type === 'saveDomainExclusion'
        ? [{ domain: message.domain, includeSubdomains: false }]
        : [];
      callback({ success: true, data: { version: 1, exclusions } });
    }) } });
    const pinia = createPinia();
    useVpnStore(pinia).applyFailoverStatus({ enabled: true, phase: 'connected' });
    const wrapper = mount(SiteRules, { props: { site: 'example.com' }, global: { plugins: [pinia] } });
    try {
      const status = wrapper.get('[role="status"]');
      expect(status.text()).toContain('Proxy · Exit unverified');
      await wrapper.get('button').trigger('click');
      await flushPromises();
      expect(status.text()).toContain('Direct · Excluded from proxy');
      await wrapper.get('button').trigger('click');
      await flushPromises();
      expect(status.text()).toContain('Proxy · Exit unverified');
    } finally {
      wrapper.unmount();
    }
  });
});
