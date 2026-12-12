import { createPinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Select from '../components/Select.vue';
import VSwitch from '../components/Switch.vue';
import Main from '../pages/Main.vue';
import SiteRules from '../components/SiteRules.vue';
import useVpnStore from '../stores/useVpnStore';

afterEach(() => vi.unstubAllGlobals());

describe('proxy routing controls', () => {
  it('shows Connected only after the background establishes the connection', async () => {
    const pinia = createPinia();
    const vpn = useVpnStore(pinia);
    const wrapper = mount(VSwitch, { global: { plugins: [pinia] } });
    try {
      const status = wrapper.get('[role="status"]');
      expect(status.text()).toBe('Disconnected');

      for (const [phase, label] of [
        ['connecting', 'Connecting…'],
        ['connected', 'Connected'],
        ['retrying', 'Reconnecting…'],
      ]) {
        vpn.applyFailoverStatus({ enabled: true, phase });
        await flushPromises();
        expect(status.text()).toBe(label);
        expect(status.classes().includes('active')).toBe(phase === 'connected');
      }

      vpn.applyFailoverStatus({ enabled: false, phase: 'off', lastError: 'proxy_configuration_failed' });
      await flushPromises();
      expect(status.text()).toBe('Connection unavailable');
    } finally {
      wrapper.unmount();
    }
  });

  it('opens the picker, focuses search and keeps the effective server separate from preference', async () => {
    const pinia = createPinia();
    const vpn = useVpnStore(pinia);
    vpn.applyFailoverStatus({
      enabled: true, phase: 'connected', selectionMode: 'automatic', preferredCountry: 'PT',
      activeServer: { id: 'pt-1', name: 'PT-01', location: 'Lisbon', country_code: 'PT' },
    });
    vi.spyOn(vpn, 'loadServers').mockResolvedValue(undefined);
    const wrapper = mount(Select, { attachTo: document.body, global: { plugins: [pinia] } });
    try {
      const trigger = wrapper.get('button[aria-controls="location-picker"]');
      expect(trigger.get('.selector-label').text()).toBe('Lisbon');
      expect(trigger.get('.selection-hint').text()).toBe('Portugal · PT-01');
      expect(trigger.attributes('aria-label')).toContain('Effective location');
      expect(wrapper.get('[role="status"]').text()).toContain('Lisbon · Portugal · PT-01');
      expect(wrapper.find('#location-search').exists()).toBe(false);
      await trigger.trigger('click');
      expect(vpn.loadServers).toHaveBeenCalledWith(true);
      expect(wrapper.get('#location-search').isVisible()).toBe(true);
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('location-search'));
      await wrapper.get('#location-search').trigger('keydown', { key: 'Escape' });
      expect(document.activeElement).toBe(trigger.element);
      expect(trigger.attributes('aria-expanded')).toBe('false');
      await trigger.trigger('click');
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('location-search'));
    } finally {
      wrapper.unmount();
    }
  });

  it('lists each server by city with its country flag, searches across countries and selects the exact server', async () => {
    const pinia = createPinia();
    const vpn = useVpnStore(pinia);
    vpn.preferredCountry = 'DE';
    vpn.servers = [
      { id: 'ams-1', location: 'Amsterdam', name: 'NL-01', country_code: 'nl' },
      { id: 'fra-1', location: 'Frankfurt', name: 'DE-01', country_code: 'DE' },
      { id: 'muc-1', location: 'München', name: 'DE-02', country_code: 'DE' },
      { id: 'muc-2', location: 'München', name: 'DE-03', country_code: 'DE' },
      { id: 'de-4', name: 'DE-04', country_code: 'DE' },
    ];
    vi.spyOn(vpn, 'loadServers').mockResolvedValue(undefined);
    const select = vi.spyOn(vpn, 'selectLocation').mockResolvedValue(undefined);
    const wrapper = mount(Select, { attachTo: document.body, global: { plugins: [pinia] } });
    try {
      const trigger = wrapper.get('button[aria-controls="location-picker"]');
      await trigger.trigger('click');
      await vi.waitFor(() => expect(wrapper.findAll('.location-choice')).toHaveLength(6));
      const choices = () => wrapper.findAll('.location-choice');
      const results = () => choices().map((button) => button.get('.location-text').text());
      const amsterdam = choices().find((button) => button.get('strong').text() === 'Amsterdam');
      const frankfurt = choices().find((button) => button.get('strong').text() === 'Frankfurt');
      expect(choices()[0].find('.country-flag').exists()).toBe(false);
      expect(amsterdam.get('.country-flag').text()).toBe(String.fromCodePoint(0x1F1F3, 0x1F1F1));
      expect(frankfurt.get('.country-flag').text()).toBe(String.fromCodePoint(0x1F1E9, 0x1F1EA));
      expect(frankfurt.get('.country-flag').attributes('aria-hidden')).toBe('true');
      expect(results()).toEqual(expect.arrayContaining([
        'FrankfurtGermany · DE-01', 'MünchenGermany · DE-02', 'MünchenGermany · DE-03', 'DE-04Germany',
      ]));
      const countryMode = wrapper.findAll('.picker-toolbar button')[0];
      await countryMode.trigger('click');
      expect(results()).toEqual(['Automatic · Any country', 'Germany', 'Netherlands']);
      await countryMode.trigger('click');
      await wrapper.get('#location-search').setValue('munchen germany');
      expect(results()).toEqual(['MünchenGermany · DE-02', 'MünchenGermany · DE-03']);
      await wrapper.findAll('.location-choice')[1].trigger('click');
      expect(select).toHaveBeenCalledWith({ selectionMode: 'manual', serverId: 'muc-2' });
      expect(document.activeElement).toBe(trigger.element);
    } finally {
      wrapper.unmount();
    }
  });

  it('shows the country once when it is already part of the connected location', () => {
    const pinia = createPinia();
    useVpnStore(pinia).applyFailoverStatus({
      enabled: true, phase: 'connected',
      activeServer: { id: 'us-1', name: 'Boston, United States', location: 'Boston, United States', country_code: 'US' },
    });
    const wrapper = mount(Select, { global: { plugins: [pinia] } });
    try {
      const trigger = wrapper.get('button[aria-controls="location-picker"]');
      expect(trigger.get('.selector-value').text()).toBe('Boston, United States');
      expect(trigger.attributes('aria-label')).toBe('Change location · Effective location · Boston, United States');
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps the connection and location controls on the home view and opens startup settings from the account menu', async () => {
    vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn((_message, callback) => {
      callback({ success: true, data: { servers: [] } });
    }) } });
    const wrapper = mount(Main, { attachTo: document.body, global: { plugins: [createPinia()] } });
    try {
      const connect = wrapper.findAll('button').find((button) => button.text() === 'Connect');
      expect(connect.isVisible()).toBe(true);
      await wrapper.get('button[aria-controls="location-picker"]').trigger('click');
      expect(wrapper.classes()).toContain('is-picking');
      expect(connect.isVisible()).toBe(false);
      const picker = wrapper.get('#location-picker');
      expect(picker.isVisible()).toBe(true);
      await picker.get('button').trigger('click');
      expect(wrapper.classes()).not.toContain('is-picking');
      expect(connect.isVisible()).toBe(true);
      expect(wrapper.find('#browser-startup').exists()).toBe(false);
      const account = wrapper.get('button[aria-label="Account and settings"]');
      await account.trigger('click');
      await vi.waitFor(() => expect(wrapper.text()).toContain('Browser settings'));
      expect(wrapper.text()).toContain('Download Midori VPN for desktop');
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

describe('plan options in the connected popup', () => {
  it('shows onboarding, usage and upgrades while a free account is already connected', async () => {
    const plan = {
      plan_slug: 'free', onboarding_required: true, limit_bytes: 2_000_000_000,
      used_bytes: 500_000_000, resets_at: '2027-01-01T00:00:00Z',
    };
    const sendMessage = vi.fn((message, callback) => callback({ success: true, data: message.type === 'chooseFreeProxyPlan'
      ? { ...plan, onboarding_required: false }
      : plan,
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const pinia = createPinia();
    useVpnStore(pinia).applyFailoverStatus({ enabled: true, phase: 'connected' });
    const wrapper = mount(Main, { global: { plugins: [pinia] } });
    try {
      await vi.waitFor(() => expect(wrapper.text()).toContain('Choose your plan'));
      expect(wrapper.text()).toContain('500 MB');
      expect(wrapper.text()).toContain('1.5 GB');
      expect(wrapper.text()).toContain('Average speed');
      await wrapper.get('.choose-free').trigger('click');
      await flushPromises();
      expect(wrapper.text()).not.toContain('Choose your plan');
      await wrapper.get('.balance-row button').trigger('click');
      expect(sendMessage).toHaveBeenCalledWith({
        type: 'openProxyCheckout', disconnectForCheckout: false, directCheckout: false,
      }, expect.any(Function));
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps both upgrade destinations when the API cannot return a balance', async () => {
    const sendMessage = vi.fn((message, callback) => callback({
      success: message.type === 'openProxyCheckout',
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const wrapper = mount(Main, { global: { plugins: [createPinia()] } });
    try {
      await vi.waitFor(() => expect(wrapper.text()).toContain('Could not refresh your data balance.'));
      await wrapper.get('.balance-row button').trigger('click');
      await flushPromises();
      await wrapper.get('.checkout-link').trigger('click');
      expect(sendMessage).toHaveBeenCalledWith({
        type: 'openProxyCheckout', disconnectForCheckout: false, directCheckout: true,
      }, expect.any(Function));
      expect(wrapper.text()).not.toContain('0 MB');
    } finally {
      wrapper.unmount();
    }
  });
});
