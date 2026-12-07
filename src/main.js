import { createApp } from 'vue';
import { createPinia } from 'pinia';

import { popupLocale } from './i18n/popup';
import App from './App.vue';
import './style.css';

document.documentElement.lang = popupLocale;
const app = createApp(App);
const pinia = createPinia();

app.use(pinia);

app.mount('#App');
