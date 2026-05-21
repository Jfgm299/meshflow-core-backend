# App Version Policy — PRD

## Contexto

MeshFlow Core soporta apps remotas instalables mediante un catálogo sincronizado desde `registry.json`. Cada app puede declarar una o más versiones, y cada instalación de usuario apunta a una versión concreta.

Ese modelo permite coexistencia real de versiones solo si existen backends separados por versión o si un mismo backend mantiene APIs versionadas en paralelo. Para MeshFlow V1 esto no es el objetivo operativo: MeshFlow no apunta a un escenario con muchos usuarios ni a mantener varios deployments de la misma app simultáneamente.

Por eso, la política deseada es simplificar el ciclo de vida: **una app remota debe ser instalable únicamente en su última versión disponible**, y Core debe forzar la actualización de instalaciones existentes a esa última versión al arrancar el sistema.

## Problema

Hoy Core conserva todas las versiones sincronizadas de una app como `available`. Eso genera tres problemas:

1. El catálogo público puede mostrar versiones viejas que ya no corresponden al backend realmente desplegado.
2. El usuario puede elegir una versión antigua durante instalación o actualización, aunque MeshFlow no mantenga ese backend antiguo vivo.
3. Una instalación puede quedar apuntando a una versión vieja aunque el único backend activo ya esté sirviendo la versión nueva.

En la práctica, si `finance@1.0.0` y `finance@1.1.0` comparten `baseUrl`, la versión instalada no controla realmente qué código responde. Esto vuelve confuso el contrato de instalación.

## Objetivos

| ID | Objetivo |
|----|----------|
| AVP-OBJ-001 | El catálogo público MUST exponer solo la última versión instalable de cada app. |
| AVP-OBJ-002 | La instalación de una app MUST usar siempre la última versión disponible. |
| AVP-OBJ-003 | La actualización de una app MUST mover siempre a la última versión disponible. |
| AVP-OBJ-004 | Core MUST forzar la actualización de instalaciones activas a la última versión al arrancar. |
| AVP-OBJ-005 | Las versiones antiguas MUST dejar de ser instalables cuando exista una versión más reciente. |
| AVP-OBJ-006 | Una versión deprecated SHOULD seguir siendo ejecutable para instalaciones existentes hasta que la migración sea segura. |

## No objetivos

| ID | No objetivo | Motivo |
|----|-------------|--------|
| AVP-NO-001 | Mantener múltiples deployments por versión | MeshFlow V1 no necesita coste operacional de backends paralelos. |
| AVP-NO-002 | Añadir versionado de rutas tipo `/v1` y `/v2` | Resolvería otro problema y obligaría a mantener APIs paralelas. |
| AVP-NO-003 | Migraciones específicas por dominio de app | Core debe seguir siendo domain-agnostic. |
| AVP-NO-004 | Eliminar físicamente versiones históricas de la base de datos | Se conserva histórico/auditoría; se controla visibilidad/instalabilidad por status. |
| AVP-NO-005 | Actualizaciones diferidas por usuario | Se elige update masivo por simplicidad operativa. |

## Requisitos funcionales

| ID | Requisito | Prioridad | Criterio de aceptación |
|----|-----------|-----------|------------------------|
| AVP-FUN-001 | Core MUST resolver siempre la última versión disponible al instalar una app. | Must | `POST /my/apps/:appId/install` instala la versión semver más alta disponible. |
| AVP-FUN-002 | Core MUST resolver siempre la última versión disponible al actualizar una app. | Must | `POST /my/apps/:appId/update` mueve a latest si existe una versión superior. |
| AVP-FUN-003 | El contrato público MUST dejar de permitir selección manual de versión. | Must | Requests con `version` explícita son rechazados o ignorados según decisión de diseño; el comportamiento documentado es latest-only. |
| AVP-FUN-004 | `GET /app-store/apps` MUST devolver solo la última versión visible por app. | Must | Cada app del catálogo expone como máximo una versión instalable. |
| AVP-FUN-005 | `GET /app-store/apps/:appId` MUST devolver solo la última versión visible de esa app. | Must | No aparecen versiones deprecated/blocked en la respuesta pública. |
| AVP-FUN-006 | Core MUST actualizar instalaciones activas a latest durante startup. | Must | Tras arrancar Core, instalaciones activas quedan apuntando a la última versión disponible cuando la migración es válida. |
| AVP-FUN-007 | Versiones antiguas MUST marcarse como `deprecated` cuando ya no sean latest. | Must | Después de sync/update, versiones no-latest quedan ocultas del catálogo público. |
| AVP-FUN-008 | Versiones `blocked` MUST no ser instalables ni ejecutables. | Must | Gateway rechaza instalaciones apuntando a versiones blocked. |
| AVP-FUN-009 | Versiones `deprecated` SHOULD no ser instalables pero seguir siendo ejecutables temporalmente. | Should | Gateway permite forward para instalaciones existentes deprecated, pero catálogo/install/update no las eligen. |

## Requisitos no funcionales

| ID | Requisito | Prioridad | Criterio de aceptación |
|----|-----------|-----------|------------------------|
| AVP-NFR-001 | La política MUST ser domain-agnostic. | Must | No hay lógica específica de Finance/Flights/etc. |
| AVP-NFR-002 | El startup update MUST ser seguro ante fallos parciales. | Must | Si latest no es válida, la instalación previa no se rompe. |
| AVP-NFR-003 | El proceso SHOULD registrar resultados observables. | Should | Logs/audit/report con instalaciones escaneadas, actualizadas, omitidas y fallidas. |
| AVP-NFR-004 | El cambio MUST preservar compatibilidad razonable con clientes existentes. | Must | La shape del catálogo conserva `versions[]`, aunque contenga solo latest. |
| AVP-NFR-005 | Startup SHOULD evitar trabajo innecesario. | Should | Instalaciones ya en latest se omiten. |

## Semántica de estados de versión

| Status | Instalable | Ejecutable por Gateway | Uso |
|--------|------------|------------------------|-----|
| `available` | Sí | Sí | Última versión activa e instalable. |
| `deprecated` | No | Sí | Versión vieja, oculta del catálogo, todavía runnable para instalaciones existentes hasta migrar. |
| `blocked` | No | No | Versión inválida o insegura; gateway debe bloquearla. |

## Flujos esperados

### Instalación

1. Usuario pide instalar `finance`.
2. Core ignora cualquier selección manual de versión.
3. Core resuelve la latest `available`.
4. Core crea instalación apuntando a esa versión.

### Actualización manual

1. Usuario pide actualizar `finance`.
2. Core resuelve la latest `available`.
3. Si la instalación ya está en latest, devuelve conflicto/no-op según contrato actual.
4. Si hay una versión superior, actualiza la instalación.

### Startup

1. Core arranca.
2. Core sincroniza registries configurados.
3. Core fuerza instalaciones activas a latest cuando hay una versión superior válida.
4. Core marca versiones no-latest como `deprecated`.
5. El catálogo público muestra solo latest.

## Riesgos

| Riesgo | Impacto | Mitigación |
|--------|---------|------------|
| Deprecar antes de actualizar rompe Gateway | Alto | Orden obligatorio: sync → force update → deprecate. Además Gateway permite deprecated. |
| Latest defectuosa rompe todas las instalaciones | Alto | Validar health/checksum antes de instalar/update; si falla, conservar versión previa. |
| Startup lento con muchas instalaciones | Medio | Batch interno, logging y skips para instalaciones ya actualizadas. |
| Frontend espera múltiples versiones | Medio | Mantener `versions[]` con un solo elemento latest. |
| Contrato de body con `version` cambia | Bajo/Medio | Rechazar explícitamente con 400 o ignorar temporalmente; documentar decisión. |

## Métricas de éxito

- El catálogo no muestra versiones antiguas.
- Instalar una app siempre instala latest.
- Actualizar una app siempre mueve a latest.
- Tras startup, instalaciones activas quedan en latest cuando la versión nueva es válida.
- Gateway no rompe instalaciones deprecated existentes salvo que estén `blocked`.

## Preguntas abiertas

| ID | Pregunta | Decisión propuesta |
|----|----------|--------------------|
| AVP-OPEN-001 | ¿Requests con `version` explícita se rechazan o se ignoran? | Rechazar con 400 para limpiar contrato. |
| AVP-OPEN-002 | ¿Startup sync debe estar siempre activo? | Sí en V1, con posible config futura para deshabilitar. |
| AVP-OPEN-003 | ¿Debe existir endpoint admin para force update manual? | Sí, como mejora útil además del startup. |
