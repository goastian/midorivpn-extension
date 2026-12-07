const AUTH_ERROR_MESSAGES = {
    origin_revoked: 'This browser is no longer authorized. Ask an administrator to restore access.',
    invalid_callback: 'The sign-in response could not be verified. Please try again.',
    service_unavailable: 'The sign-in service is temporarily unavailable. Please try again.',
};

export function authErrorMessage(error: unknown): string {
    if (!error || typeof error !== 'object' || !('code' in error)) return '';
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' && Object.hasOwn(AUTH_ERROR_MESSAGES, code)
        ? popupMessages[code as keyof typeof AUTH_ERROR_MESSAGES] : '';
}

export { AUTH_ERROR_MESSAGES };

const en = {
  accountMenu: 'Account and settings', user: 'Midori user', account: 'Astian Account', back: 'Back',
  manageAccount: 'Manage account', logout: 'Log out', close: 'Close',
  welcome: 'Secure & private browsing', welcomeHelp: 'Sign in to use the browser proxy. Other apps require the desktop client.',
  browserProxy: 'Browser proxy', serverSelection: 'Server selection', encrypted: 'Encrypted', poweredBy: 'Protected by',
  signIn: 'Sign in to Midori VPN', signingIn: 'Connecting to Authentik…',
  signInFailed: 'Could not sign in. Try again.',
  origin_revoked: AUTH_ERROR_MESSAGES.origin_revoked, invalid_callback: AUTH_ERROR_MESSAGES.invalid_callback,
  service_unavailable: AUTH_ERROR_MESSAGES.service_unavailable,
  connect: 'Connect', disconnect: 'Disconnect', connecting: 'Connecting…',
  disconnected: 'Disconnected', unverified: 'Proxy not verified', retrying: 'Reconnecting…',
  interrupted: 'Proxy unavailable', permissions: 'Allow Midori VPN access to all sites in your browser’s extension settings.',
  connectionError: 'Could not change the connection. Try again.',
  location: 'Virtual Location', preference: 'Preferred location', effective: 'Effective location',
  anyCountry: 'Automatic · Any country', unavailable: 'Unavailable',
  chooseLocation: 'Change location', search: 'City, country or server',
  automatic: 'Automatic', countryList: 'Automatic by country', serverList: 'Cities and servers', recent: 'Recent',
  favorite: 'Add to favorites', unfavorite: 'Remove from favorites', refresh: 'Refresh',
  loading: 'Loading locations…', noLocations: 'No locations found.', catalogError: 'Could not load locations. Try refreshing.',
  saveError: 'Could not save the change. Try again.',
  countryUnavailable: 'No reachable servers in', countrySuggestion: 'Switch to',
  desktop: 'Midori VPN Desktop', desktopHelp: 'System-wide WireGuard & Mesh', download: 'Download app',
  settings: 'Browser settings', startup: 'When the browser opens', startupResume: 'Restore previous connection',
  startupConnect: 'Connect automatically', startupOff: 'Stay disconnected',
  rememberRecent: 'Remember recent locations', clearRecent: 'Clear recents',
  siteRoute: 'Site route', excluded: 'Direct · Excluded from proxy', proxyRoute: 'Proxy · Exit unverified',
  offRoute: 'Midori VPN is off', waitingRoute: 'Proxy unavailable',
  excludeQuick: 'Exclude', useProxy: 'Use proxy', exclude: 'Exclude this domain', protect: 'Remove this exclusion', exclusions: 'Domain exclusions',
  exclusionHelp: 'Rules apply to each request’s destination, including redirects and third-party resources.',
  domain: 'Domain', subdomains: 'Include subdomains', exact: 'Exact domain', add: 'Save exclusion', remove: 'Remove',
  noRules: 'No domain exclusions.', invalidDomain: 'Enter a domain such as example.com.',
  ruleLimit: 'You can save up to 100 exclusions.', ruleError: 'Could not apply the change. Check your browser’s proxy settings.',
  requiredBypass: 'Direct · Required by the browser or Midori VPN',
};

const es: typeof en = {
  accountMenu: 'Cuenta y ajustes', user: 'Usuario de Midori', account: 'Cuenta de Astian', back: 'Volver',
  manageAccount: 'Gestionar cuenta', logout: 'Cerrar sesión', close: 'Cerrar',
  welcome: 'Navegación segura y privada', welcomeHelp: 'Inicia sesión para usar el proxy del navegador. Para otras aplicaciones, usa el cliente de escritorio.',
  browserProxy: 'Proxy del navegador', serverSelection: 'Selección de servidores', encrypted: 'Cifrado', poweredBy: 'Protegido por',
  signIn: 'Iniciar sesión en Midori VPN', signingIn: 'Conectando con Authentik…',
  signInFailed: 'No se pudo iniciar sesión. Inténtalo de nuevo.',
  origin_revoked: 'Este navegador ya no está autorizado. Pide a un administrador que restablezca el acceso.',
  invalid_callback: 'No se pudo verificar la respuesta de inicio de sesión. Inténtalo de nuevo.',
  service_unavailable: 'El servicio de inicio de sesión no está disponible temporalmente. Inténtalo de nuevo.',
  connect: 'Conectar', disconnect: 'Desconectar', connecting: 'Conectando…',
  disconnected: 'Desconectado', unverified: 'Proxy sin verificar', retrying: 'Reconectando…',
  interrupted: 'Proxy no disponible', permissions: 'Permite que Midori VPN acceda a todos los sitios en los ajustes de extensiones del navegador.',
  connectionError: 'No se pudo cambiar la conexión. Inténtalo de nuevo.',
  location: 'Ubicación virtual', preference: 'Ubicación preferida', effective: 'Ubicación efectiva',
  anyCountry: 'Automática · Cualquier país', unavailable: 'No disponible',
  chooseLocation: 'Cambiar ubicación', search: 'Ciudad, país o servidor',
  automatic: 'Automática', countryList: 'Automática por país', serverList: 'Ciudades y servidores', recent: 'Recientes',
  favorite: 'Añadir a favoritos', unfavorite: 'Quitar de favoritos', refresh: 'Actualizar',
  loading: 'Cargando ubicaciones…', noLocations: 'No se encontraron ubicaciones.', catalogError: 'No se pudieron cargar las ubicaciones. Prueba a actualizar.',
  saveError: 'No se pudo guardar el cambio. Inténtalo de nuevo.',
  countryUnavailable: 'No hay servidores accesibles en', countrySuggestion: 'Cambiar a',
  desktop: 'Midori VPN para escritorio', desktopHelp: 'WireGuard y Mesh para todo el sistema', download: 'Descargar aplicación',
  settings: 'Ajustes del navegador', startup: 'Al abrir el navegador', startupResume: 'Restaurar la conexión anterior',
  startupConnect: 'Conectar automáticamente', startupOff: 'Mantener desconectado',
  rememberRecent: 'Recordar ubicaciones recientes', clearRecent: 'Borrar recientes',
  siteRoute: 'Ruta del sitio', excluded: 'Directa · Excluido del proxy', proxyRoute: 'Proxy · Salida sin verificar',
  offRoute: 'Midori VPN está desactivado', waitingRoute: 'Proxy no disponible',
  excludeQuick: 'Excluir', useProxy: 'Usar proxy', exclude: 'Excluir este dominio', protect: 'Quitar esta exclusión', exclusions: 'Exclusiones por dominio',
  exclusionHelp: 'Las reglas se aplican al destino de cada solicitud, incluidas redirecciones y recursos de terceros.',
  domain: 'Dominio', subdomains: 'Incluir subdominios', exact: 'Dominio exacto', add: 'Guardar exclusión', remove: 'Quitar',
  noRules: 'No hay exclusiones por dominio.', invalidDomain: 'Escribe un dominio como example.com.',
  ruleLimit: 'Puedes guardar hasta 100 exclusiones.', ruleError: 'No se pudo aplicar el cambio. Revisa los ajustes de proxy del navegador.',
  requiredBypass: 'Directa · Requerida por el navegador o Midori VPN',
};

const pt: typeof en = {
  accountMenu: 'Conta e configurações', user: 'Usuário do Midori', account: 'Conta Astian', back: 'Voltar',
  manageAccount: 'Gerenciar conta', logout: 'Sair', close: 'Fechar',
  welcome: 'Navegação segura e privada', welcomeHelp: 'Entre para usar o proxy do navegador. Para outros aplicativos, use o cliente para computador.',
  browserProxy: 'Proxy do navegador', serverSelection: 'Seleção de servidores', encrypted: 'Criptografado', poweredBy: 'Protegido pela',
  signIn: 'Entrar no Midori VPN', signingIn: 'Conectando ao Authentik…',
  signInFailed: 'Não foi possível entrar. Tente novamente.',
  origin_revoked: 'Este navegador não está mais autorizado. Peça a um administrador para restaurar o acesso.',
  invalid_callback: 'Não foi possível verificar a resposta de login. Tente novamente.',
  service_unavailable: 'O serviço de login está temporariamente indisponível. Tente novamente.',
  connect: 'Conectar', disconnect: 'Desconectar', connecting: 'Conectando…',
  disconnected: 'Desconectado', unverified: 'Proxy não verificado', retrying: 'Reconectando…',
  interrupted: 'Proxy indisponível', permissions: 'Permita que o Midori VPN acesse todos os sites nas configurações de extensões do navegador.',
  connectionError: 'Não foi possível alterar a conexão. Tente novamente.',
  location: 'Localização virtual', preference: 'Localização preferida', effective: 'Localização efetiva',
  anyCountry: 'Automática · Qualquer país', unavailable: 'Indisponível',
  chooseLocation: 'Alterar localização', search: 'Cidade, país ou servidor',
  automatic: 'Automática', countryList: 'Automática por país', serverList: 'Cidades e servidores', recent: 'Recentes',
  favorite: 'Adicionar aos favoritos', unfavorite: 'Remover dos favoritos', refresh: 'Atualizar',
  loading: 'Carregando localizações…', noLocations: 'Nenhuma localização encontrada.', catalogError: 'Não foi possível carregar as localizações. Tente atualizar.',
  saveError: 'Não foi possível salvar a alteração. Tente novamente.',
  countryUnavailable: 'Nenhum servidor acessível em', countrySuggestion: 'Mudar para',
  desktop: 'Midori VPN para computador', desktopHelp: 'WireGuard e Mesh em todo o sistema', download: 'Baixar aplicativo',
  settings: 'Configurações do navegador', startup: 'Ao abrir o navegador', startupResume: 'Restaurar a conexão anterior',
  startupConnect: 'Conectar automaticamente', startupOff: 'Manter desconectado',
  rememberRecent: 'Lembrar localizações recentes', clearRecent: 'Limpar recentes',
  siteRoute: 'Rota do site', excluded: 'Direta · Excluído do proxy', proxyRoute: 'Proxy · Saída não verificada',
  offRoute: 'O Midori VPN está desativado', waitingRoute: 'Proxy indisponível',
  excludeQuick: 'Excluir', useProxy: 'Usar proxy', exclude: 'Excluir este domínio', protect: 'Remover esta exclusão', exclusions: 'Exclusões por domínio',
  exclusionHelp: 'As regras se aplicam ao destino de cada solicitação, incluindo redirecionamentos e recursos de terceiros.',
  domain: 'Domínio', subdomains: 'Incluir subdomínios', exact: 'Domínio exato', add: 'Salvar exclusão', remove: 'Remover',
  noRules: 'Nenhuma exclusão por domínio.', invalidDomain: 'Digite um domínio como example.com.',
  ruleLimit: 'Você pode salvar até 100 exclusões.', ruleError: 'Não foi possível aplicar a alteração. Confira as configurações de proxy do navegador.',
  requiredBypass: 'Direta · Exigida pelo navegador ou pelo Midori VPN',
};

export const POPUP_MESSAGES = { en, es, pt };
export function resolvePopupLocale(language?: string): keyof typeof POPUP_MESSAGES {
  const code = language?.toLowerCase().split('-')[0];
  return code === 'es' || code === 'pt' ? code : 'en';
}

export const popupLocale = resolvePopupLocale(globalThis.navigator?.language);
export const popupMessages = Object.freeze(POPUP_MESSAGES[popupLocale]);
let regions: Intl.DisplayNames | undefined;
export function regionName(code?: string): string {
  if (!code || !/^[A-Z]{2}$/i.test(code)) return code || '';
  regions ||= new Intl.DisplayNames([popupLocale], { type: 'region' });
  return regions.of(code) || code;
}
