# App Version Policy — Plan de Batches

Este plan implementa la política **latest-only** para apps remotas en MeshFlow Core. Ningún batch está implementado todavía; este documento define el orden de trabajo.

---

## AVP-B00 — Documentar política latest-only

| Campo | Detalle |
|---|---|
| Objetivo | Crear PRD, diseño técnico y plan de batches para formalizar la decisión de producto/arquitectura. |
| Requisitos cubiertos | AVP-OBJ-001 a AVP-OBJ-006 como planificación. |
| Archivos/Módulos esperados | `docs/app-version-policy/00_prd.md`, `01_technical_design.md`, `02_batches.md`. |
| Tests requeridos | No aplica; documentación. |
| Comandos de verificación | Revisión manual de docs. |

---

## AVP-B01 — Latest-only lifecycle API

| Campo | Detalle |
|---|---|
| Objetivo | Eliminar selección manual de versión en instalación/actualización/reinstall y resolver siempre latest. |
| Requisitos cubiertos | AVP-FUN-001, AVP-FUN-002, AVP-FUN-003. |
| Archivos/Módulos esperados | `src/modules/app-installations/app-installations.controller.ts`, `app-installations.service.ts`, `app-installations.dto.ts`, tests asociados. |
| Cambios esperados | `install()` y `update()` dejan de aceptar `requestedVersion` público; internamente usan `resolveLatestAvailableVersion()`. Requests con `version` explícita deben rechazarse con `400` si se adopta contrato strict. |
| Tests requeridos | Instalar con múltiples versiones instala latest; actualizar mueve a latest; update estando en latest devuelve conflicto/no-op existente; request con `version` explícita falla si se implementa strict. |
| Comandos de verificación | `npm run test:unit -- app-installations` o suite equivalente; `npm run typecheck`. |

---

## AVP-B02 — Catálogo público muestra solo latest

| Campo | Detalle |
|---|---|
| Objetivo | Hacer que `GET /app-store/apps` y `GET /app-store/apps/:appId` devuelvan solo la última versión instalable por app. |
| Requisitos cubiertos | AVP-FUN-004, AVP-FUN-005. |
| Archivos/Módulos esperados | `src/modules/app-registry/app-registry.service.ts`, `app-registry.types.ts` si hace falta, `app-store.controller` tests. |
| Cambios esperados | Filtrar versiones por `status = available`, ordenar semver desc y conservar solo la primera en `versions[]`. |
| Tests requeridos | Catálogo con `1.0.0`, `1.1.0`, `deprecated`, `blocked` devuelve solo latest available; app detail idem. |
| Comandos de verificación | `npm run test:unit -- app-registry app-store`; `npm run typecheck`. |

---

## AVP-B03 — Semántica de Gateway para deprecated/blocked

| Campo | Detalle |
|---|---|
| Objetivo | Evitar que una versión deprecated rompa instalaciones existentes mientras bloquea versiones blocked. |
| Requisitos cubiertos | AVP-FUN-008, AVP-FUN-009. |
| Archivos/Módulos esperados | `src/modules/app-gateway/app-gateway.service.ts`, tests de gateway. |
| Cambios esperados | Gateway permite versiones `available` y `deprecated`; rechaza `blocked`. |
| Tests requeridos | Forward funciona con available; forward funciona con deprecated; blocked devuelve error; headers MeshFlow siguen inyectados. |
| Comandos de verificación | `npm run test:unit -- app-gateway`; `npm run typecheck`. |

---

## AVP-B04 — Force-update interno de instalaciones

| Campo | Detalle |
|---|---|
| Objetivo | Agregar método interno para actualizar todas las instalaciones activas a la última versión disponible. |
| Requisitos cubiertos | AVP-FUN-006, AVP-NFR-002, AVP-NFR-003, AVP-NFR-005. |
| Archivos/Módulos esperados | `src/modules/app-installations/app-installations.service.ts`, types DTO internos si hace falta, tests. |
| Cambios esperados | Nuevo método `updateAllInstalledToLatest()` que escanea instalaciones activas, actualiza las que están en versión vieja, omite las ya latest y reporta fallos. |
| Tests requeridos | Actualiza instalaciones viejas; omite instalaciones latest; ignora uninstalled; maneja app sin latest; produce conteos `scanned`, `updated`, `skippedLatest`, `failed`. |
| Comandos de verificación | `npm run test:unit -- app-installations`; `npm run typecheck`. |

---

## AVP-B05 — Deprecar versiones no-latest

| Campo | Detalle |
|---|---|
| Objetivo | Marcar versiones antiguas como `deprecated` después de que latest esté disponible y las instalaciones hayan sido actualizadas. |
| Requisitos cubiertos | AVP-FUN-007. |
| Archivos/Módulos esperados | `src/modules/app-registry/app-registry.service.ts`, tests. |
| Cambios esperados | Nuevo método `deprecateNonLatestVersions()` que conserva la semver más alta available por app y marca otras available como deprecated; no toca blocked. |
| Tests requeridos | Depreca `1.0.0` cuando `1.1.0` existe; conserva latest available; no modifica blocked; idempotente si se ejecuta dos veces. |
| Comandos de verificación | `npm run test:unit -- app-registry`; `npm run typecheck`. |

---

## AVP-B06 — Startup orchestration

| Campo | Detalle |
|---|---|
| Objetivo | Ejecutar la política latest-only al arrancar Core. |
| Requisitos cubiertos | AVP-FUN-006, AVP-FUN-007, AVP-NFR-002, AVP-NFR-003. |
| Archivos/Módulos esperados | Nuevo `AppVersionPolicyStartupService` o equivalente, wiring en módulo correspondiente, tests. |
| Cambios esperados | `OnApplicationBootstrap` ejecuta en orden: `syncConfiguredSources()` → `updateAllInstalledToLatest()` → `deprecateNonLatestVersions()`. |
| Tests requeridos | Orquestador llama métodos en orden; si sync falla no depreca; si force-update falla parcialmente reporta sin bloquear startup de forma destructiva según decisión final. |
| Comandos de verificación | `npm run test:unit -- app-version-policy app-registry app-installations`; `npm run typecheck`. |

---

## AVP-B07 — Admin observability/manual trigger

| Campo | Detalle |
|---|---|
| Objetivo | Exponer o mejorar visibilidad admin del proceso de latest-only para debugging operativo. |
| Requisitos cubiertos | AVP-NFR-003. |
| Archivos/Módulos esperados | `app-store.controller.ts` o nuevo controller admin, service result types, tests. |
| Cambios esperados | Opcional: endpoint admin para ejecutar force-update manual o extender respuesta de sync con summary de versiones/instalaciones. |
| Tests requeridos | Admin puede disparar operación; usuario no-admin recibe forbidden; respuesta incluye contadores. |
| Comandos de verificación | `npm run test:unit -- app-store`; `npm run typecheck`. |

---

## AVP-B08 — Integración completa latest-only

| Campo | Detalle |
|---|---|
| Objetivo | Cubrir flujo completo de sync → install → new version → startup policy → catalog/gateway. |
| Requisitos cubiertos | Regresión transversal AVP. |
| Archivos/Módulos esperados | Integration specs de app registry/installations/gateway. |
| Tests requeridos | App `1.0.0` instalada; sync de `1.1.0`; startup policy actualiza instalación; `1.0.0` deprecated; catálogo muestra solo `1.1.0`; gateway forward usa `x-meshflow-app-version: 1.1.0`. |
| Comandos de verificación | `npm run test:integration` con DB habilitada según contrato del repo; `npm run typecheck`; `npm run lint`. |

---

## Orden recomendado

1. AVP-B00 — Documentación.
2. AVP-B01 — API latest-only.
3. AVP-B02 — Catálogo latest-only.
4. AVP-B03 — Gateway deprecated runnable / blocked blocked.
5. AVP-B04 — Force-update interno.
6. AVP-B05 — Deprecación no-latest.
7. AVP-B06 — Startup orchestration.
8. AVP-B07 — Observability/admin trigger opcional.
9. AVP-B08 — Integración transversal.

## Notas de implementación

- No deprecar versiones viejas antes de permitir Gateway sobre `deprecated` o antes de force-update; ese orden puede cortar tráfico.
- No borrar versiones históricas de DB en V1; usar `status`.
- Mantener `versions[]` en el contrato de catálogo con un solo elemento para minimizar ruptura frontend.
- Core debe seguir siendo domain-agnostic: nada de Finance-specific migrations.
