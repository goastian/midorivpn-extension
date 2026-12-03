# Validación de G17

Fecha: 2 de diciembre de 2026. Estado: **[ ] Parcial**.

G17 cubre capacidades de la extensión. No requiere una aplicación de escritorio ni mensajería nativa; esa integración permanece separada en F39/M4-04/N01.

## Cambios y resultado

Se añadió una prueba de integración que compila la extensión de producción y opera navegadores reales mediante CDP y Marionette. No añade casos unitarios. Reutiliza el arranque y los clientes de [test-proxy.mjs](../scripts/test-proxy.mjs).

La prueba detectó que el panel heredaba las dimensiones fijas del popup, 360 × 560. Los manifiestos ahora apuntan a `panel.html`, que carga la misma aplicación y adapta el cuerpo al ancho y alto disponibles. El popup conserva su documento propio. También se permitió reducir el logotipo para evitar que invada el botón de cuenta en el panel estrecho de Firefox 150. Se inspeccionaron las capturas del panel y sus controles de privacidad.

| Estado | Recorrido de integración | Chromium 158.0.8127.88 | Firefox 161.0 | Firefox 150.0 |
|---|---|---|---|---|
| [X] | Permisos nativos `privacy` y DNR, valores efectivos y rechazo de preferencias inválidas | Aprobado | Aprobado | Aprobado |
| [X] | Persistencia versionada y preferencias después de logout | Aprobado | Aprobado | Aprobado |
| [X] | Reaplicación después de reiniciar Chromium o recargar el complemento Firefox | Aprobado | Aprobado | Aprobado |
| [X] | Conflicto con otra extensión real, sin sobrescribir su ajuste; restauración al liberar el propio | Aprobado | Aprobado | Aprobado |
| [X] | Regla DNR propia conservada tras recarga y retirada al desconectar explícitamente | Aprobado | Aprobado | Aprobado |
| [X] | Panel nativo, controles efectivos persistidos al reabrir, sin desborde ni solapamiento del logotipo | 360 × 445 | 331 × 542 | 252 × 580 |
| [ ] Parcial | STUN desde una web HTTPS: referencia positiva, protección y recuperación | Aprobado | Aprobado | Referencia no válida en este laboratorio |
| [ ] | Rutas independientes por contenedor Firefox | No aplicable | Sin implementar | Sin implementar |

En Chromium 158 y Firefox 161, el servidor STUN recibió solicitudes sin protección, dejó de recibir UDP directo con `webRtcProtection` activo y volvió a recibirlo al liberar el ajuste. Se verificó además el valor efectivo nativo con un proxy configurado. Es una prueba de la restricción de UDP en este escenario, no una certificación general de ausencia de fugas.

Firefox 150 supera los recorridos de permisos, preferencias, conflictos, DNR y panel. Su ensayo STUN no proporciona una referencia positiva: no llega tráfico aun con política nativa `default` y `peerConnectionEnabled: true`. El resultado no acredita protección ni demuestra una fuga. El mínimo declarado `150.0` se conserva; su cobertura WebRTC sigue pendiente de un ensayo válido.

Un primer ensayo desde una página interna de extensión no era representativo de navegación web. Se sustituyó por el sitio HTTPS de laboratorio. El código final mantiene la política `disable_non_proxied_udp`; no deshabilita globalmente `RTCPeerConnection`.

## Reproducción

Requiere Linux con `bwrap`, `ip`, `node`, `openssl`, las dependencias locales del proyecto y los navegadores instalados. Desde la raíz de la extensión:

```sh
bash scripts/test-g17-isolated.sh all
bash scripts/test-g17-isolated.sh chrome
bash scripts/test-g17-isolated.sh firefox
```

Para comprobar otro binario de Firefox ya descargado y verificado:

```sh
G17_FIREFOX_DIR=/ruta/al/directorio/firefox bash scripts/test-g17-isolated.sh firefox
```

El script copia los archivos de aplicación y prueba, sin `.env`, `.git` ni perfiles personales. Ejecuta cada navegador en un espacio de red separado, con servicios HTTP/HTTPS/STUN locales, certificados efímeros, credenciales ficticias y una interfaz de laboratorio `192.0.2.2`. No tiene conectividad externa. Los permisos especiales de depuración y la desactivación del sandbox interno del navegador se limitan a este entorno encerrado por `bwrap`; no forman parte del paquete de la extensión.

El directorio de resultados se imprime al comenzar. Contiene JSON por navegador con cada comprobación y su estado, y capturas PNG de los paneles. Un recorrido fallido devuelve código distinto de cero. La ausencia de contenedores se informa como capacidad pendiente y no como una prueba aprobada.

## Evidencia de esta ejecución

- Recorrido completo de Chromium 158 y Firefox 161, incluidos controles reales: `/tmp/midori-g17/accepted-ui-all.log`; JSON y capturas en `/tmp/midori-g17-sandbox-gH4LBg/results/`.
- Paneles después de corregir el logotipo: `/tmp/midori-g17/panel-final-all.log` y `/tmp/midori-g17/panel-final-150.log`; resultados en `/tmp/midori-g17-sandbox-CuVXIw/results/` y `/tmp/midori-g17-sandbox-JX7GpB/results/`. Los valores de ambos controles se aplican mediante sus casillas, se conservan al reabrir y se liberan desde la misma UI.
- Firefox 150: `/tmp/midori-g17/diagnostic150-final.log`. Se utilizó el archivo oficial de Mozilla con SHA-512 contrastado con su manifiesto de sumas, en un directorio temporal.
- Regresión: `typecheck`, los 176 tests existentes y `lint` aprobados; registro `/tmp/midori-g17/regression.log`.
- Los archivos temporales son evidencia local de esta ejecución, no artefactos permanentes de CI. El script permite reproducirlos.

## Pendiente antes de marcar G17 con X

- Implementar y probar permisos, persistencia y enrutamiento por `cookieStoreId` para contenedores Firefox, incluido aislamiento de conexiones y sesiones.
- Completar STUN en Firefox 150 con una referencia positiva y validar TURN y llamadas reales con la protección activada y desactivada.
- Comprobar políticas administradas, retirada del permiso, suspensión/reinicio completo de Firefox y ventanas privadas dentro del alcance ofrecido.

Las comprobaciones anteriores no sustituyen la validación de credenciales/core de G07 ni la inspección de retención del despliegue pendiente en G14. El ajuste de tamaño del panel sigue la guía CSS consultada en Modern Web Guidance.
