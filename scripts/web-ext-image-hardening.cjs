'use strict'

// web-ext 10.6.0 -> addons-linter 10.10.0 uses image-size 2.0.2. The latest
// image-size release has unpatched infinite-loop advisories in its ICNS, JXL,
// and HEIF parsers. MidoriVPN store assets are PNG, so disable the affected
// formats before addons-linter loads the shared module instance.
const { disableTypes } = require('image-size')

disableTypes(['heif', 'icns', 'jxl', 'jxl-stream'])

// Older cheerio-select expects domutils to re-export isTag. The patched
// domutils 4.1 line uses the same predicate but imports it from domhandler.
// Restore that export only in the web-ext process, never in the bundles.
const { registerHooks } = require('node:module')
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context)
    if (url.endsWith('/node_modules/domutils/dist/index.js')) {
      return { ...result, source: `${result.source}\nexport { isTag } from 'domhandler';\n` }
    }
    return result
  },
})
