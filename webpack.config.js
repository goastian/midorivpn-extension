const fs = require('fs');
const path = require('path');
const { merge } = require('webpack-merge');
const { VueLoaderPlugin } = require('vue-loader');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

const webpack = require('webpack');
const { version } = require('./package.json');
const { app_env, browser } = require('./config/config.js');
const { parseProbeOrigins } = require('./config/probe-origins.js');
const { edgeProbeConnectSources } = require('./src/utils/edge-probe.ts');
const privacyProfiles = require('./src/privacy/profiles.json');
const EDGE_PROBE_ORIGINS = parseProbeOrigins(process.env.EDGE_PROBE_ORIGINS);

const requiredEnvironment = [
  'APP_ENV',
  'API_URL',
  'ACCOUNT_URL',
  'PUBLIC_BASE_URL',
  'AUTHENTIK_ISSUER',
  'AUTHENTIK_AUTHORIZATION_URL',
  'AUTHENTIK_CLIENT_ID',
  'AUTHENTIK_REDIRECT_URI',
];
const missingEnvironment = requiredEnvironment.filter((name) => !process.env[name]?.trim());
if (missingEnvironment.length > 0) {
  throw new Error(`Missing required extension environment: ${missingEnvironment.join(', ')}`);
}

const API_URL = process.env.API_URL.trim();
const ACCOUNT_URL = process.env.ACCOUNT_URL.trim();
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL.trim();
const AUTHENTIK_ISSUER = process.env.AUTHENTIK_ISSUER.trim();
const AUTHENTIK_AUTHORIZATION_URL = process.env.AUTHENTIK_AUTHORIZATION_URL.trim();
const AUTHENTIK_CLIENT_ID = process.env.AUTHENTIK_CLIENT_ID.trim();
const AUTHENTIK_REDIRECT_URI = process.env.AUTHENTIK_REDIRECT_URI.trim();
const APP_NAME = process.env.APP_NAME?.trim() || 'MidoriVPN';
const DEBUG_DIAG = process.env.DEBUG_DIAG === 'true';
const PERMISSIONS_CLOSE_DELAY_SECONDS = process.env.PERMISSIONS_CLOSE_DELAY_SECONDS?.trim() || '5';

function safeOrigin(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

function buildExtensionPagesCsp() {
  const origins = [API_URL, ACCOUNT_URL, AUTHENTIK_ISSUER, AUTHENTIK_AUTHORIZATION_URL]
    .map(safeOrigin)
    .filter(Boolean);
  const probeSources = edgeProbeConnectSources(PUBLIC_BASE_URL, EDGE_PROBE_ORIGINS);

  const connectSrc = ["'self'", ...new Set([...origins, ...probeSources])].join(' ');
  // In development the popup connects to webpack-dev-server (HMR / sockjs).
  const devSources = app_env === 'development'
    ? " http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*"
    : '';
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}${devSources}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function manifestMerge(fileMain, fileBrowser) {
  const main = JSON.parse(fs.readFileSync(fileMain, 'utf8'));
  const browserManifest = JSON.parse(fs.readFileSync(fileBrowser, 'utf8'));
  const manifest = merge(main, browserManifest);
  manifest.version = version;

  if (manifest.background && Array.isArray(manifest.background.scripts)) {
    manifest.background.scripts = Array.from(new Set(manifest.background.scripts));
  }

  const hostPermissions = Array.from(new Set([
    ...(manifest.host_permissions || []),
    ...(manifest.optional_host_permissions || []),
    '<all_urls>',
  ]));
  delete manifest.optional_host_permissions;

  const extensionCsp = buildExtensionPagesCsp();
  if (browser === 'firefox') {
    delete manifest.background?.service_worker;
    manifest.browser_action = { ...manifest.action, ...manifest.browser_action };
    delete manifest.action;
    // Firefox treats MV3 host grants as revocable. MV2 puts the same scope
    // in the required permissions list so it is granted on install or upgrade.
    manifest.permissions = Array.from(new Set([...(manifest.permissions || []), ...hostPermissions]));
    delete manifest.host_permissions;
    manifest.content_security_policy = extensionCsp;
  } else {
    delete manifest.background?.scripts;
    delete manifest.browser_specific_settings;
    manifest.host_permissions = hostPermissions;
    manifest.content_security_policy = {
      ...(manifest.content_security_policy || {}),
      extension_pages: extensionCsp,
    };
  }

  return JSON.stringify(manifest, null, 2);
}

const privacyEntries = {
  workers: 'workers',
  notifications: 'notifications',
  ...Object.fromEntries([1, 2, 3].map(offset => [`agent-${offset}`, `agent=${offset}`])),
};
for (const [id, { locale }] of Object.entries(privacyProfiles)) {
  privacyEntries[`locale-${locale}`] = `locale=${locale}`;
  privacyEntries[`zone-${id}`] = `zone=${id}`;
  privacyEntries[`geo-${id}`] = `geo=${id}`;
}

const config = {
  mode: app_env,
  entry: {
    popup: './src/main.js',
    background: path.join(__dirname, 'src', 'background', 'index.ts'),
    welcome: path.join(__dirname, 'src', 'welcome.js'),
    ...Object.fromEntries(Object.entries(privacyEntries).map(([name, query]) =>
      [`privacy/${name}`, {
        import: `./src/privacy/page.js?${query}`,
        filename: '[name].js',
      }])),
  },
  output: {
    path: path.join(__dirname, 'dist'),
    globalObject: 'globalThis',
    environment: {
      globalThis: true,
    },
    filename: ({ chunk }) => {
      if (chunk.name == 'background') {
        return '[name].js';
      }
      return '[name].[contenthash].js';
    },
    publicPath: '/',
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: [
          MiniCssExtractPlugin.loader,
          { loader: 'css-loader' },
        ]
      },
      {
        test: /\.vue$/,
        loader: 'vue-loader'
      },
      {
        test: /\.(js|ts)$/,
        exclude: /node_modules/,
        loader: 'babel-loader',
      },
      {
        test: /\.(jpe?g|png|svg|webp)$/,
        type: 'asset/resource',
        generator: {
          filename: 'assets/[name].[contenthash][ext]',
        },
      },
    ],
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  plugins: [
    new webpack.DefinePlugin({
      'process.env.API_URL': JSON.stringify(API_URL),
      'process.env.ACCOUNT_URL': JSON.stringify(ACCOUNT_URL),
      'process.env.PUBLIC_BASE_URL': JSON.stringify(PUBLIC_BASE_URL),
      'process.env.EDGE_PROBE_ORIGINS': JSON.stringify([...EDGE_PROBE_ORIGINS, safeOrigin(API_URL)].filter(Boolean).join(',')),
      'process.env.AUTHENTIK_ISSUER': JSON.stringify(AUTHENTIK_ISSUER),
      'process.env.AUTHENTIK_CLIENT_ID': JSON.stringify(AUTHENTIK_CLIENT_ID),
      'process.env.AUTHENTIK_AUTHORIZATION_URL': JSON.stringify(AUTHENTIK_AUTHORIZATION_URL),
      'process.env.AUTHENTIK_REDIRECT_URI': JSON.stringify(AUTHENTIK_REDIRECT_URI),
      'process.env.APP_ENV': JSON.stringify(app_env),
      'process.env.BROWSER': JSON.stringify(browser),
      'process.env.APP_NAME': JSON.stringify(APP_NAME),
      'process.env.NODE_ENV': JSON.stringify(app_env),
      'process.env.DEBUG_DIAG': JSON.stringify(String(DEBUG_DIAG)),
      'process.env.PERMISSIONS_CLOSE_DELAY_SECONDS': JSON.stringify(PERMISSIONS_CLOSE_DELAY_SECONDS),
    }),
    new VueLoaderPlugin(),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'public', 'index.html'),
      filename: 'popup.html',
      chunks: ['popup'],
      cache: false,
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'public', 'panel.html'),
      filename: 'panel.html',
      chunks: ['popup'],
      cache: false,
    }),
    new HtmlWebpackPlugin({
      template: path.join(__dirname, 'public', 'welcome.html'),
      filename: 'welcome.html',
      chunks: ['welcome'],
      cache: false,
    }),
    new CopyWebpackPlugin({
      patterns: [
        {
          from: path.join(__dirname, 'manifest', 'main.json'),
          to: path.join(__dirname, 'dist', 'manifest.json'),
          force: true,
          transform(_path, _content) {
            return Buffer.from(
              manifestMerge(
                './manifest/main.json',
                `./manifest/${browser == 'firefox' ? 'firefox' : 'chrome'}.json`
              )
            )
          }
        },
        {
          from: path.join(__dirname, 'compressed-assets'),
          to: path.join(__dirname, 'dist', 'icons'),
          globOptions: { ignore: ['**/midori.png', '**/title.png'] }
        }
      ]
    }),
    new MiniCssExtractPlugin({
      filename: '[name].[contenthash].css',
    }),
  ],
  optimization: {
    splitChunks: {
      chunks: (chunk) => chunk.name === 'popup',
      minSize: 10000,
      maxSize: 50000,
    },
  },
}

if (config.mode == 'development') {
  config.devtool = 'cheap-module-source-map'
}

module.exports = config;
