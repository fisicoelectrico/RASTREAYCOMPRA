# RastreaYCompra

App para seguir precios en tiendas de Colombia y comprar cuando bajen.
Escribes un producto, ves las coincidencias **agrupadas por modelo**, eliges qué ofertas
seguir, fijas un **precio objetivo**, y la app revisa los precios **cada 6 horas** y guarda
el historial por tienda.

> **Estado: fase 1.** Tiendas activas: **MercadoLibre** (nuevo y usado) y **Éxito** (VTEX).
> Alertas, el resto de tiendas, Amazon/AliExpress y el APK vienen en las fases siguientes.
> El diseño sigue el mockup aprobado en [`mockup/`](mockup/index.html).

---

## 1. Arquitectura en una imagen

```mermaid
flowchart LR
  subgraph Celular["Celular / navegador"]
    PWA["PWA React<br/>(app/)"]
  end

  subgraph Supabase
    AUTH["Auth<br/>correo + contraseña"]
    DB[("PostgreSQL<br/>busquedas · vigilados<br/>ofertas · historial_precios<br/>+ RLS")]
    FB["Edge Function<br/><b>buscar</b>"]
    FR["Edge Function<br/><b>revisar-precios</b>"]
    CRON["pg_cron<br/>0 */6 * * *"]
  end

  subgraph Tiendas
    ML["API MercadoLibre<br/>/sites/MCO/search<br/>/items?ids="]
    VTEX["Éxito (VTEX)<br/>/api/catalog_system/pub/products/search"]
  end

  PWA -- "1 · buscar(consulta, filtro)" --> FB
  FB -- "en paralelo" --> ML & VTEX
  FB -- "grupos por modelo" --> PWA
  PWA -- "2 · rastrear: insert vigilado + ofertas" --> DB
  CRON -- "3 · cada 6 h (pg_net)" --> FR
  FR -- "precio actual por lotes" --> ML & VTEX
  FR -- "historial + precio actual" --> DB
  PWA -- "4 · lee vigilados e historial" --> DB
  PWA --- AUTH
```

Tres ideas sostienen el diseño:

1. **Las tiendas solo se tocan desde el servidor** (Edge Functions). El celular nunca habla con
   MercadoLibre ni con Éxito: así evitamos bloqueos de CORS, escondemos credenciales y podemos
   cambiar un conector sin publicar otra versión de la app.
2. **Un conector = un traductor.** Cada tienda devuelve su JSON a su manera; el conector lo
   convierte a una `Oferta` común (`supabase/functions/_shared/tipos.ts`), siempre en pesos y con
   el **precio final** ya calculado. Agrupar, guardar y graficar no saben de qué tienda vino.
3. **La base de datos se defiende sola.** Con Row Level Security cada usuario solo ve lo suyo, y
   los precios solo los escribe el servidor. Si la app tuviera un error, no podría falsear un
   historial ni leer el de otra persona.

## 2. Qué pasa en cada paso

### Paso 1 · Buscar (`supabase/functions/buscar`)

1. Recibe `{ consulta: "rtx 5060", filtro: "nueva" | "usada" | "ambas" }` con el token del usuario.
2. Llama a todos los conectores **en paralelo**, cada uno con 12 s de límite. Si una tienda falla,
   la búsqueda sigue con las demás y la app muestra cuál no respondió.
3. Junta todas las ofertas y las pasa por `agrupar()` (ver sección 3).
4. Guarda la búsqueda en `busquedas` (alimenta "Búsquedas recientes").

| Tienda | Endpoint | Filtro nueva/usada | Qué se guarda como id |
|---|---|---|---|
| MercadoLibre | `GET api.mercadolibre.com/sites/MCO/search?q=…&condition=new\|used&limit=50` | parámetro `condition` | id de la publicación (`MCO…`) |
| Éxito | `GET exitocol.vtexcommercestable.com.br/api/catalog_system/pub/products/search?ft=…&_from=0&_to=49` | solo vende nuevo | `skuId` (lo que exactamente se compra) |

> **Por qué ese host y no www.exito.com.** El dominio público está detrás de Cloudflare y a un
> servidor le responde 403 ("Just a moment..."). Toda tienda VTEX tiene además su host nativo
> `{cuenta}.vtexcommercestable.com.br`, que expone el mismo catálogo sin ese bloqueo. Se comprobó
> desde Supabase el 2026-11-20. Los enlaces que ve el usuario se reescriben a `www.exito.com`.

En VTEX un producto tiene varios SKU (color, capacidad) y cada SKU puede venderlo más de un
seller del marketplace. El conector toma el seller **con stock y menor precio**. En la práctica,
para tecnología Éxito casi siempre aparece sin precio propio y venden sellers externos; la app
muestra "Vendido por …" para que se sepa a quién se le compra.

### Paso 2 · Rastrear (desde la app)

La app inserta directamente en `vigilados` (el modelo, con su precio objetivo) y en `ofertas`
(cada publicación elegida). Un **trigger** escribe el primer punto del historial con el precio del
momento, así la gráfica tiene dato desde el minuto cero.

### Paso 3 · Revisar cada 6 horas (`supabase/functions/revisar-precios`)

`pg_cron` ejecuta a las 00:00, 06:00, 12:00 y 18:00 UTC (7 p. m., 1 a. m., 7 a. m. y 1 p. m. en
Colombia) un `net.http_post` hacia la función, con un secreto propio en la cabecera `x-cron-secret`.
Ese secreto vive **solo en Vault**: la función no lo guarda, le pregunta a la base de datos si el
que recibió es válido (`cron_secreto_valido`). Una sola fuente de verdad y nada que copiar a mano.
La función:

- agrupa las ofertas activas por conector y pide los precios **por lotes** (MercadoLibre: 20 ids por
  llamada con `/items?ids=`; VTEX: 25 SKU por llamada con `fq=skuId:`),
- guarda una fila en `historial_precios` por oferta y actualiza el precio actual,
- si una publicación no aparece **3 revisiones seguidas**, la marca como no disponible,
- si una tienda entera falla, no toca sus ofertas y se reintenta en 6 h.

El botón **"Revisar ahora"** de la app llama la misma función con el token del usuario; en ese
caso solo revisa sus propias ofertas.

### Paso 4 · Ver (desde la app)

La app lee `vigilados → ofertas → historial_precios` de los últimos 90 días en una sola consulta
y calcula en el celular: mejor precio de hoy, variación a 30 días, mínimo histórico y promedio.

## 3. Cómo se agrupan los resultados por modelo

Archivo: `supabase/functions/_shared/agrupar.ts`. Sin IA ni librerías, para que sea predecible y
se pueda probar.

1. **Normalizar el título**: minúsculas, sin tildes, `8 GB` → `8gb`, `165 Hz` → `165hz`, y se
   quitan palabras genéricas ("tarjeta", "video", "nuevo", "original"...).
2. **Filtrar**: se descarta lo que no contiene todas las palabras buscadas (tolera `rtx5060`).
3. **Separar el ruido** (va aparte, como en el mockup):
   - *Variante*: un sufijo justo después del número buscado → "5060 **Ti**", "15 **Pro**".
   - *Otra categoría*: el título empieza por "portátil", "computador", "funda", "soporte"...
   - *Accesorio*: todo lo buscado aparece después de "para" → "Kit limpieza **para** RTX 5060".
4. **Agrupar** por similitud de palabras (índice de Jaccard ≥ 0,5) con dos candados poka-yoke:
   - **misma marca** (del atributo de la tienda o de una lista de marcas conocidas),
   - **ningún número en conflicto**: cada número se clasifica por su forma (`8gb` → `#gb`,
     `5060` → `#`, `2x` → `#x`); si dos títulos tienen la misma clase con valores distintos
     (8gb vs 16gb, 5060 vs 5070), **nunca** se juntan, por más parecido que sea el resto.
   - En MercadoLibre, dos publicaciones del mismo `catalog_product_id` se juntan directo.
5. **Nombrar** el grupo con el título más limpio (se prefiere el de la cadena sobre el del
   marketplace) y darle una **clave estable** (palabras comunes a la mayoría del grupo), que es la
   que se guarda en `vigilados.clave_modelo`.

Las pruebas (`conectores_test.ts`) cubren justo esto: que las MSI Ventus de MercadoLibre y Éxito
queden juntas, que la Ti, los portátiles y el soporte vayan aparte, que 8 GB y 16 GB no se mezclen
y que la clave no cambie con el orden de llegada.

### Seguir el modelo (vendedores nuevos)

Al rastrear no se guarda solo la publicación exacta: se guarda **el modelo** (`clave_modelo`, la
consulta y el filtro nueva/usada). En cada revisión de 6 h, `revisar-precios` repite la búsqueda
guardada (una vez por consulta, aunque varios modelos la compartan), reagrupa y busca "el mismo
grupo" con `encontrarGrupo()`, en este orden de confianza:

1. Un grupo que contenga un producto de catálogo de MercadoLibre ya visto (`ids_catalogo`): exacto.
2. La misma clave.
3. La clave más parecida (Jaccard ≥ 0,6), **con la misma marca y sin números en conflicto**.

Candados (poka-yoke) para que no entre basura: nunca un grupo marcado como ruido, se respeta el
filtro nueva/usada, nunca vuelve lo que el usuario quitó con × (`ids_descartados`) y como máximo
entran 10 ofertas nuevas por modelo y revisión (las más baratas). Las que entran así quedan con
`descubierta = true` y la app las marca "Nueva oferta encontrada". El interruptor "Buscar vendedores
nuevos de este modelo" (`seguir_modelo`) apaga todo esto para ese modelo.

### 3b. Censo de ofertas (pestaña "Ofertas")

Responde otra pregunta: no "¿cuánto vale este producto?", sino **"¿qué bajó de verdad en las
áreas que me interesan?"**. Cada usuario elige áreas (Homecenter → Energía solar, Éxito →
Tecnología…). La función `censo` recorre **completas** las áreas que alguien eligió, una vez al día,
en tandas cada 5 minutos (máx. ~40 páginas y 100 s por tanda, para respetar los límites de las
Edge Functions y no golpear a las tiendas).

**¿Contra qué se mide "bajó"?** (`_shared/censo.ts`, función pura `actualizar()`):

| Base | Qué compara | Para qué sirve |
|---|---|---|
| **Mediana 30 d** (por defecto) | precio de hoy vs. mediana de los 30 días anteriores, sin contar hoy | detecta rebajas reales; no se deja engañar por "subo el precio una semana y luego lo rebajo" |
| Precio anterior | vs. el último precio distinto | ver qué cambió hoy |
| Tachado | vs. el precio normal que declara la tienda | funciona desde el día 1, pero a veces está inflado |

Con menos de 7 días de historia, la mediana usa el tachado (la app lo marca "poca historia").
Las pruebas incluyen justo el caso del precio inflado: contra el tachado parece 20 % de descuento,
contra la mediana en realidad subió.

**Volumen y disco** (Supabase Free = 500 MB compartidos): Homecenter completo son ~50–80 mil
productos (~2.000 páginas de 40). Guardar un precio por producto por día llenaría el disco en meses,
así que:
- `censo_productos`: **una fila por producto**, con los últimos 30 precios diarios en un arreglo
  (`precios_30d`); de ahí sale la mediana sin consultar historia.
- `censo_precios`: historia larga **solo cuando el precio cambia**.
- Solo se recorren las áreas que alguien eligió (`censo_intereses`).

Topes de las tiendas: Homecenter corta en 9.900 resultados por categoría y VTEX en 2.500, por eso
las áreas grandes se definen por subcategorías (`AREAS` en `censo.ts`). Si una categoría toca el
tope, el área queda marcada `truncada`.

### 3c. Canasta familiar (pestaña "Canasta")

Compara la lista de mercado entre **D1, Olímpica y Éxito**. Las tres montan su tienda en
VTEX, así que usan el mismo conector (`_shared/vtex.ts`); D1 es su tienda de domicilios
(`domicilios.tiendasd1.com`). ARA no tiene tienda en línea y queda en espera.

1. **Equivalentes, no marcas.** D1 y ARA venden casi todo con marca propia, así que se compara
   "huevo AA de cualquier marca". El usuario marca qué productos cuentan como equivalentes.
2. **Por unidad.** `_shared/canasta.ts` lee el tamaño del nombre ("2000 Ml", "(5000 gr)",
   "X30 Unds", "18 Un … 33 Mts") y calcula precio por kg, litro, unidad o metro.
3. **Ruido.** Buscar "aceite girasol" trae atún en aceite de girasol; "azúcar" trae Red Bull
   sin azúcar. Reglas: el tipo de producto va al principio del nombre, el tamaño debe estar y
   en la misma unidad, solo vendedor propio (no marketplace) y nada 2,5 veces más caro por
   unidad que la mediana.
4. **Plan de compra** (`_shared/canasta_plan.ts`, lo calcula la app al instante): cada cosa en
   su tienda más barata y luego se juntan tiendas mientras una tienda extra ahorre menos que el
   **ahorro mínimo** que fija cada usuario (por defecto $10.000).
5. **Revisión cada 6 h** (`supabase/functions/canasta`, cron `canasta-cada-6h`): actualiza
   precios, guarda historial y suma equivalentes nuevos de tamaño parecido; lo descartado no vuelve.

Precios de las tiendas en línea: las tres dan el mismo precio en todo el país (probado con
códigos postales de Bogotá, Medellín, Barranquilla, Cali y Valledupar).
### 3d. Alertas y notificaciones (pestaña "Alertas")

En cada revisión de 6 horas, `_shared/alertas.ts` compara la lectura nueva con la anterior y crea
una fila en `alertas` cuando:

- el precio final **cruza** el precio objetivo (antes estaba por encima; así no se repite cada 6 h),
- baja **5 % o más** frente a la revisión anterior, o
- vuelve a estar disponible.

Al terminar, `revisar-precios` manda las alertas pendientes por **Web Push estándar con llaves
VAPID** (`_shared/push.ts`, librería `web-push`), sin Firebase:

1. En la app, "Activar notificaciones" pide permiso, suscribe el service worker con la llave pública
   (la entrega la función `notificar`) y guarda la suscripción con la RPC `registrar_dispositivo`.
2. El servidor cifra cada alerta para cada suscripción del usuario y la envía con `Urgency: high`
   (Android no la retrasa). 404/410 = suscripción muerta: se borra. 5 fallos seguidos, también.
3. `public/push-sw.js` (importado en el service worker) muestra la notificación aunque la app
   esté cerrada; al tocarla abre la oferta en la tienda.

"Enviar notificación de prueba" llama `notificar` con `{"accion":"prueba"}`. Funciona en Chrome de
Android con la PWA servida por HTTPS (o la APK TWA, que es la misma PWA); no en un WebView.

## 4. Precio final

Decisión: **el precio que se muestra es siempre el precio final**.

- Los precios publicados en Colombia ya incluyen IVA.
- Si la tienda informa envío gratis en la búsqueda (MercadoLibre `free_shipping`), el envío es 0.
- Si la tienda **no** informa el envío en la búsqueda, se muestra "Envío por calcular" junto a la
  oferta y el precio final es el publicado. En la fase 2 se puede calcular con tu código postal
  (MercadoLibre `/items/{id}/shipping_options?zip_code=`, VTEX `simulation`).
- Amazon y AliExpress (fase 3) sumarán envío internacional e impuestos estimados de importación.

En la base de datos cada fila guarda `precio`, `envio` (null = desconocido) y `precio_final`, así
el cálculo se puede revisar o mejorar sin perder historia.

## 5. Base de datos

Migración: `supabase/migrations/20261120000000_fase1.sql`.

| Tabla | Para qué | Quién escribe |
|---|---|---|
| `busquedas` | consultas hechas, para "recientes" | el usuario (vía función buscar) |
| `vigilados` | un modelo que sigues + precio objetivo | el usuario |
| `ofertas` | cada publicación concreta + precio actual | el usuario crea/borra; **solo el servidor cambia precios** |
| `historial_precios` | un punto por oferta y revisión | solo trigger y servidor |
| `vigilados_resumen` (vista) | mejor precio y última revisión por modelo | — |

Los permisos por tabla se declaran explícitamente (`20261120000200_permisos.sql`), porque los
proyectos Supabase recientes ya no dan permisos automáticos a la API sobre tablas nuevas.

Candados de datos: un usuario no puede colgar ofertas en el vigilado de otro (trigger
`oferta_mismo_dueno`), no puede hacer `UPDATE` a precios, y borrar un vigilado borra en cascada sus
ofertas e historial. `supabase/tests/prueba_rls.sql` comprueba todo esto con dos usuarios.

## 6. Estructura del repositorio

```
app/                         PWA en React + Vite
  src/api/                   capa de datos: supabase.ts (real) y demo.ts (sin backend)
  src/pantallas/             Buscar, Modelo (ofertas + precio objetivo), Vigilados, Detalle, Alertas, Entrar
  src/componentes/           gráficos SVG, iconos, selector nueva/usada
supabase/
  migrations/                esquema, RLS, trigger y pg_cron
  functions/_shared/         tipos, conectores (mercadolibre.ts, vtex.ts), agrupar.ts, pruebas y fixtures
  functions/buscar/          Edge Function de búsqueda
  functions/revisar-precios/ Edge Function del cron
  tests/                     prueba de RLS en PostgreSQL local
mockup/                      prototipo navegable aprobado
```

## 7. Probarlo

### Modo demo (sin Supabase)

```bash
cd app
npm install
npm run dev        # abre http://localhost:5173
```

Sin variables de entorno la app abre en **modo demo**: usa respuestas grabadas de MercadoLibre y
Éxito (las mismas de las pruebas) y **la misma función `agrupar()`** del servidor. Prueba buscar
`rtx 5060`, `fluke 117` o `hoymiles hms-800w`. El historial es simulado.

### Pruebas del backend

```bash
deno test -A supabase/functions/_shared     # pruebas sin internet: conectores, agrupación, seguir el modelo, token ML, censo, alertas, Web Push y canasta
```

Para la prueba de RLS en un PostgreSQL local:

```bash
psql -d prueba -f supabase/tests/stub_supabase.sql
sed '/create extension/d' supabase/migrations/*.sql | psql -d prueba
psql -d prueba -f supabase/tests/prueba_rls.sql
psql -d prueba -f supabase/tests/prueba_censo.sql   # catálogo legible, intereses privados, base de comparación
psql -d prueba -f supabase/tests/prueba_canasta.sql  # canasta privada, solo aceptar/descartar, sin candidatos ajenos
psql -d prueba -f supabase/tests/prueba_alertas.sql # alertas privadas, solo marcar leídas, celulares por cuenta
```

## 8. Despliegue

**Desplegado el 2026-11-20 en el proyecto Supabase "organizado"** (`iobwejsklryixkzotpyh`):
las 5 migraciones, las funciones `buscar`, `revisar-precios` y `ml-autorizar`, el cron cada 6 h y los dos
secretos de Vault (`project_url`, `cron_secret`). La app ya trae la URL y la publishable key en
`app/.env.production`, así que `npm run build` genera una versión conectada a ese proyecto.

Pendiente para que MercadoLibre funcione: su API responde **403** a llamadas sin token (comprobado
desde Supabase). Se usa OAuth de MercadoLibre (`authorization_code` + `refresh_token`):

1. Crea una app en developers.mercadolibre.com.co → DevCenter → "Crear aplicación".
   - **URI de redirect:** `https://iobwejsklryixkzotpyh.supabase.co/functions/v1/ml-autorizar`
   - PKCE: desactivado. Permisos: solo lectura basta.
2. Guarda el *App ID* y la *Clave secreta* como secretos de las Edge Functions
   (Dashboard → Edge Functions → Secrets): `ML_CLIENT_ID` y `ML_CLIENT_SECRET`.
   Nunca en el repositorio ni en un chat.
3. Abre una vez `https://iobwejsklryixkzotpyh.supabase.co/functions/v1/ml-autorizar` y pulsa
   "Autorizar" con tu cuenta de MercadoLibre.

Desde ahí el token vive en la tabla `ml_credenciales` (una sola fila, sin acceso desde la app, solo
service role) y `_shared/ml_token.ts` lo renueva solo 5 min antes de que venza. El `refresh_token`
de MercadoLibre es de un solo uso, así que se guarda con `update ... where refresh_token = anterior`:
si dos funciones renuevan a la vez, la segunda relee el que guardó la primera. La primera cuenta que
autoriza queda fijada (otra cuenta recibe 409).

**Censo (2026-11-21):** migración `20261121000500_censo.sql` + función `censo` (`--no-verify-jwt`,
la llama pg_cron con el secreto). La primera llamada sincroniza la tabla `censo_areas`.

**Alertas (2026-11-29):** migraciones `20261121000600_alertas.sql` y `20261129000700_vapid_vault.sql`,
función `notificar` (con JWT) y `revisar-precios` nueva. Las llaves VAPID viven en Vault
(`vapid_public`, `vapid_private`; generadas con `npx web-push generate-vapid-keys`, la privada nunca
va al repo). Si se definen los secretos `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`, tienen prioridad.

### APK de Android (TWA) y actualizaciones sin reinstalar

La APK es una **Trusted Web Activity** (carpeta `twa/`): no lleva la interfaz adentro. Al abrirla,
Chrome carga la PWA publicada en `https://precios.fisicoelectrico.com` (Cloudflare Pages, también
responde en `rastreaycompra.pages.dev`) a pantalla completa, sin barra de
direcciones. Por eso **los cambios de interfaz llegan solos**:

1. Un push a la rama por defecto que toque `app/` dispara `.github/workflows/web.yml`, que construye
   la PWA y la publica en Cloudflare Pages (gratis).
2. Al abrir la app, el service worker (vite-plugin-pwa, `registerType: "autoUpdate"`) ve que hay
   versión nueva, la descarga y recarga la pantalla.
3. Sin conexión, el service worker sirve la última versión guardada (los precios necesitan red, igual
   que antes).

Solo hay que instalar una APK nueva cuando cambia algo de `twa/` (ícono, colores, dominio, permisos).
`.github/workflows/apk.yml` corre únicamente en ese caso: *Actions* → la ejecución → *Artifacts* →
`rastreaycompra-apk`.

- **Llave:** la APK se firma con la llave de prueba fija `twa/app/rastreaycompra-debug.keystore`
  (la misma de la antigua APK de Capacitor, mismo paquete `com.rastreaycompra.app`), así se instala
  encima sin desinstalar. Su huella SHA-256 va en `app/public/.well-known/assetlinks.json`: así
  Chrome comprueba que la web y la APK son del mismo dueño y oculta la barra de direcciones. Si
  cambias la llave (por ejemplo para Play Store), actualiza la huella:
  `keytool -list -v -keystore <llave> | grep SHA256`.
- **Notificaciones:** las Web Push de la PWA las entrega Chrome, y la APK las "delega" para que
  salgan con el nombre e ícono de RastreaYCompra (`DelegationService` de androidbrowserhelper, declarado en el manifest).
- **Requisito:** Chrome (u otro navegador compatible) en el celular. Si no lo hay, abre en un WebView.
- **Dominio:** `precios.fisicoelectrico.com`, agregado como *Custom domain* del proyecto de Pages
  (CNAME hacia `rastreaycompra.pages.dev`). El dominio queda grabado en la APK: para cambiarlo, edita
  el valor por defecto en `twa/app/build.gradle` o crea la variable del repositorio `TWA_HOST` (Settings → Secrets and variables → Actions → Variables) y recompila la APK.
- **Secretos para publicar la web:** `CLOUDFLARE_API_TOKEN` (permiso *Cloudflare Pages: Edit*) y
  `CLOUDFLARE_ACCOUNT_ID`. Sin ellos, web.yml compila pero no publica.
- Compilar a mano: `cd twa && ./gradlew assembleDebug -PtwaHost=precios.fisicoelectrico.com`
  (requiere Android SDK y Java 17+).

Para desplegar en otro proyecto:

```bash
supabase link --project-ref <ref>
supabase db push
supabase functions deploy buscar
supabase functions deploy revisar-precios --no-verify-jwt
supabase functions deploy ml-autorizar --no-verify-jwt
supabase functions deploy censo --no-verify-jwt
```

y una sola vez en el SQL Editor:

```sql
select vault.create_secret('https://<ref>.supabase.co', 'project_url');
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret');
```

## 9. Fases

| Fase | Alcance | Estado |
|---|---|---|
| 1 | MercadoLibre + Éxito (VTEX), búsqueda agrupada por modelo, filtro nueva/usada, precio objetivo, historial cada 6 h | **este PR** |
| 2 | Más tiendas VTEX (Carulla, Jumbo, Metro…), alertas push (objetivo, bajada > 5 %, stock), envío por código postal | siguiente |
| 2b | Homecenter (API propia, sin scraping), censo de ofertas por áreas, APK con Capacitor (luego TWA) | **hecho** |
| 3 | Scraping con navegador para Alkosto, Ktronix, Amazon, AliExpress (precio final con importación) | — |
| 4 | APK firmada para Play Store | — |

Agregar una tienda VTEX es una línea en `supabase/functions/_shared/conectores.ts`:
`crearConectorVtex({ id: "carulla", nombre: "Carulla", dominio: "www.carulla.com" })`.
