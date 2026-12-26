# Valor local

Dashboard para consultar el dólar BCV, euro BCV y dólar Binance en Venezuela usando [DolarApi](https://dolarapi.com/docs/venezuela/), [BCV Today](https://bcv.today/api/) como respaldo histórico por fecha y la consulta pública de [Binance P2P](https://p2p.binance.com/).

## Ejecutar localmente

Desde esta carpeta:

```bash
python3 server.py
```

Luego abre `http://127.0.0.1:4173` (escucha solo en esta máquina; usa `HOST=0.0.0.0 python3 server.py` para abrirla desde el teléfono).

## Regla de fechas

- Viernes consulta la fecha actual hasta las 6:00 p. m. (hora de Caracas).
- Desde las 6:00 p. m. del viernes, durante sábado y domingo, y al comenzar el lunes, dólar y euro BCV consultan la fecha del lunes y luego la siguiente fecha hábil.
- Las respuestas históricas solo son válidas si su fecha coincide exactamente con la solicitada. Si DolarApi está atrasada, se consulta la publicación más reciente del BCV por fecha como respaldo, sin fijar tasas manuales.
- Binance consulta el mercado P2P público de `USDT/VES` con `Todos los métodos de pago`, sin monto escrito y mostrando anuncios de comerciantes, igual que la vista de Binance.
- La tarjeta toma el menor anuncio de compra (`BUY`) y el mayor anuncio de venta (`SELL`) entre los 20 anuncios de comerciantes consultados.
- El monto principal mostrado es el promedio de ambos precios: `(compra + venta) / 2`.
- Si Binance P2P no responde, se usa DolarApi como respaldo y se indica en pantalla.

La app refresca al cargar, con el botón `Actualizar` y automáticamente cada 10 minutos (pausado con la pestaña oculta; al volver refresca si pasaron 10 min). `/api/binance` responde con `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`: la app siempre pide la misma URL (sin parámetros) y comparte ese caché de 60 s; la función ignora la query y reutiliza el último dato 60 s. `manifest.json` y `sw.js` la hacen instalable (PWA); el service worker nunca cachea `/api/*` ni las APIs externas.

## Publicar en Vercel

El archivo `api/binance.js` expone el proxy de Binance como función serverless; Vercel detecta automáticamente los archivos dentro de `/api`. No necesita variables de entorno ni API key.

## Favicon

`favicon.svg` contiene el ícono del dashboard y ya está enlazado desde `index.html`.
