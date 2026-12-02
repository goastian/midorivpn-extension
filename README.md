<div style="text-align: center;">
    <img src="./public/icons/icon128.png" />
</div>

<h1 style="text-align: center;">Midorivpn-extension</h1>

<p style="text-align: center">
  <img alt="Chrome" src="https://img.shields.io/badge/Chrome-Supported-brightgreen?logo=googlechrome" />
  <img alt="Firefox" src="https://img.shields.io/badge/Firefox-Supported-orange?logo=firefox-browser" />
  <img alt="Vue.js" src="https://img.shields.io/badge/Built%20with-Vue.js-42b883?logo=vue.js" />
  <img alt="Pinia" src="https://img.shields.io/badge/State-Pinia-yellow?logo=pinia" />
  <img alt="Webpack" src="https://img.shields.io/badge/Bundler-Webpack-1c78c0?logo=webpack" />
  <img alt="License" src="https://img.shields.io/badge/License-AGPLv3-blue.svg" />
</p>


A modern and lightweight VPN extension built with **Vue**, **Pinia**, and **Webpack**, compatible with **Chrome** and **Firefox**.
It provides traffic redirection through configurable HTTP/S proxy servers and allows easy configuration switching based on the environment (`development`, `production`) and the browser.

The popup and welcome page share Astian's visual identity through `public/brand/theme.css`: mint surfaces, dark green controls, and locally bundled Selawik fonts. The font license is included in `public/brand/fonts/Selawik-OFL.txt`. The popup uses a 360 × 560 layout, adapts to touch screens, and respects `prefers-reduced-motion`. The location selector supports arrow keys, Home, End, Enter, and Escape.

After building, run `npm run test:popup` on Linux with Firefox and Xvfb installed. This opens the actual toolbar popup in an isolated temporary profile and checks its size with and without a session. To check Midori, run `npm run test:popup -- --binary /usr/bin/midori`. The test substitutes only the background in a temporary copy, uses local fixture data, and leaves the installed extension and browser profiles untouched. ImageMagick's `import`, when installed, saves screenshots under `/tmp/midorivpn-popup-regression`.


## 🚀 Key Features

- 🔐 Traffic redirection through proxies (VPN mode).
- 🌍 Cross-platform support: **Chrome** and **Firefox**.
- ⚙️ Dynamic configuration using `.env` files.
- 📦 Automated build with Webpack + ready-to-publish ZIP.
- 💾 Persistent storage using `Pinia` + `chrome.storage`.
- 🧩 Modern interface built with **Vue 3**.

---

## 🖥️ Demo / Preview

<p align="center">
  <img src="./public/midori-extension.png" alt="Extension Preview" width="100%" />
</p>

[watch demo on YouTube](https://www.youtube.com/embed/83VCygYjnVE?si=lTGSfOZFGnyZ4y3T)

---

## 🏁 Getting Started

This section will help you set up the VPN Extension project on your local machine for development and testing purposes.

### ✅ Prerequisites

Make sure you have the following installed on your system:

- [Node.js](https://nodejs.org/) (22.15+ on the 22.x line, 24.x, or 26+). CI uses Node 22.x; `@types/node` follows that runtime.
- [npm](https://www.npmjs.com/)
- A Chromium-based browser (e.g. Chrome, Edge) or Firefox

To verify if you have Node.js and npm installed:

```bash
node -v
npm -v
```
If not installed, download and install them from the official website.

---

## 🧰 Local Installation and Setup
This section explains how to clone the repository and run the project in local development mode.

## 📥 Clone the repository
```bash
git clone https://github.com/goastian/midorivpn-extension
cd midorivpn-extension
```

## 📦 Install dependencies
Use npm to install the required packages:

```bash
npm ci
```

Use `nvm use` to select the Node 22 runtime used in CI. Unit tests run in Node because the current suite exercises OAuth, HTTP helpers, proxy routing, and the privacy bridge without a DOM. The Firefox popup test above covers the rendered interface. Dependabot checks npm updates weekly and groups compatible minor and patch releases.

The dependency refresh keeps Babel 7, Pinia 3, dotenv 17, Vitest 4, and TypeScript 6 on their existing major lines. In particular, `typescript-eslint` 8.74 requires TypeScript below 6.1. The lockfile was resolved with `npm update --before=2026-12-02T00:00:00Z` because Babel 7.29.17 referenced unpublished packages at update time; use `npm ci` to reproduce the verified tree.

## ⚙️ Environment Configuration (.env)
Copy the example file .env.example and rename it to `.env`:
```bash
cp .env.example .env
```

Inside the `.env` file, configure the necessary variables. For example:
```bash
BROWSER=firefox
APP_ENV=development
```

## 🚧 Run in development mode
This command builds the extension and keeps a watcher active to automatically reload files when changes are made:

```js
npm run dev //The generated files will be in the dist/ folder.
```

## 📦 Build for production
This command optimizes and generates the files ready for publishing or packaging:

```bash
npm run build
```
---

## 🙌 Ready to use!

With these steps, you have your environment set up to develop, test, and build your own multiplatform VPN extension.

---

**Built with ❤️ using Vue, Pinia, and Webpack**

---
