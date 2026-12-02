const config = require('../webpack.config.js');
const { port, host } = require('./config.js');

const path = require('path');
const webpack = require('webpack');
const webpackDevServer = require('webpack-dev-server');

const compiler = webpack(config);

const server = new webpackDevServer({
  hot: true,
  liveReload: false,
  client: {
    webSocketTransport: 'ws',
  },
  webSocketServer: 'ws',
  port: port,
  host: host,
  static: {
    directory: path.join(__dirname, '../dist')
  },
  devMiddleware: {
    publicPath: `${host}:${port}/`,
    writeToDisk: true
  },
  headers: {
    'Access-Control-Allow-Origin': '*',
  },
  allowedHosts: 'all',
}, compiler);

(async () => {
  await server.start();
})();
