import { createApp } from 'vue';
import { createPinia } from 'pinia';

import { popupLocale } from './i18n/popup';
import { detectMobile } from './utils/platform';
import App from './App.vue';
import './style.css';

document.documentElement.lang = popupLocale;
if (detectMobile(navigator.userAgent, navigator.maxTouchPoints)) {
    document.documentElement.dataset.platform = 'mobile';
}
const app = createApp(App);
const pinia = createPinia();

app.use(pinia);

app.mount('#App');
