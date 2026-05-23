# Settings V2.0 — Plan de Batches

Este plan implementa Settings V2.0 en orden incremental. Ningún batch está implementado todavía; este documento define el orden de trabajo.

---

## SV2-B00 — Documentación de Settings V2.0

| Campo | Detalle |
|---|---|
| Objetivo | Crear PRD, diseño técnico y plan de batches. |
| Requisitos cubiertos | SV2-OBJ-001 a SV2-OBJ-007 como planificación. |
| Archivos/Módulos esperados | `docs/settings-v2/00_prd.md`, `01_technical_design.md`, `02_batches.md`. |
| Tests requeridos | No aplica; documentación. |
| Comandos de verificación | `git status --short`; revisión manual de docs. |

---

## SV2-B01 — Persistencia de settings schema en registry sync

| Campo | Detalle |
|---|---|
| Objetivo | Resolver y persistir `manifest.settings.schema`/descriptor schema durante sync de apps. |
| Requisitos cubiertos | SV2-FUN-002, SV2-FUN-003, SV2-NFR-002, SV2-NFR-006. |
| Archivos/Módulos esperados | `src/database/schema/apps.schema.ts`, migración Drizzle, `src/modules/app-manifest/app-manifest.service.ts`, `src/modules/app-registry/app-registry.service.ts`, `src/modules/core-apps/*`. |
| Cambios esperados | Nueva tabla `app_settings_schemas`; resolución de schema URL; persistencia por `appVersionId`; soporte `internal://` para schemas de `system-core`. |
| Tests requeridos | Manifest con settings schema válido persiste schema; schema inválido falla sync; schema cambia al cambiar versión; descriptors system-core tienen schema resoluble. |
| Comandos de verificación | `npm run test:unit -- app-manifest app-registry core-apps`; `npm run typecheck`; `npm run db:generate` si hay migración. |

---

## SV2-B02 — Discovery/list/detail de app settings

| Campo | Detalle |
|---|---|
| Objetivo | Exponer Apps section dentro de Settings con apps instaladas configurables. |
| Requisitos cubiertos | SV2-FUN-002, SV2-FUN-004, SV2-NFR-001. |
| Archivos/Módulos esperados | `src/modules/settings/settings.controller.ts`, `settings.service.ts`, `settings.dto.ts`, tests; posibles query helpers de installations. |
| Cambios esperados | `GET /settings/apps` lista instalaciones activas con schema; `GET /settings/apps/:appId` devuelve metadata, schema persistido y valores actuales. |
| Tests requeridos | Usuario ve solo sus apps instaladas; app sin schema no aparece o aparece como no configurable según contrato; no hay lógica por dominio. |
| Comandos de verificación | `npm run test:unit -- settings`; `npm run typecheck`. |

---

## SV2-B03 — Update/validación de app settings

| Campo | Detalle |
|---|---|
| Objetivo | Permitir guardar preferencias no-secret validadas contra schema persistido. |
| Requisitos cubiertos | SV2-FUN-005, SV2-FUN-006, SV2-NFR-006. |
| Archivos/Módulos esperados | `src/modules/settings/settings.service.ts`, `settings.dto.ts`, AJV helper/cache opcional, tests. |
| Cambios esperados | `PATCH /settings/apps/:appId` valida payload con AJV; upsert de `app_settings`; errores 400 estructurados; rechazo explícito de campos secretos si se adopta vocabulario interno. |
| Tests requeridos | Payload válido se guarda; payload inválido falla; usuario no puede escribir app no instalada; `settingsJson` no acepta tokens/API keys. |
| Comandos de verificación | `npm run test:unit -- settings`; `npm run typecheck`. |

---

## SV2-B04 — Endpoint runtime de config efectiva

| Campo | Detalle |
|---|---|
| Objetivo | Separar config runtime de contratos de UI de Settings. |
| Requisitos cubiertos | SV2-FUN-007, SV2-NFR-005. |
| Archivos/Módulos esperados | Nuevo controller/service en `src/modules/app-runtime-config/` o integración segura en `app-gateway`; tests. |
| Cambios esperados | `GET /apps/:appId/config` o endpoint gateway/internal devuelve valores efectivos no-secret para la instalación/contexto autorizado. |
| Tests requeridos | App lee su config; app no lee config de otra app; usuario no instalado recibe 404/403; no se devuelven credentials. |
| Comandos de verificación | `npm run test:unit -- app-runtime-config app-gateway`; `npm run typecheck`. |

---

## SV2-B05 — Expansión de system settings

| Campo | Detalle |
|---|---|
| Objetivo | Expandir Settings Center general sin mezclarlo con settings de apps. |
| Requisitos cubiertos | SV2-FUN-001. |
| Archivos/Módulos esperados | `src/modules/settings/settings.controller.ts`, `settings.service.ts`, `settings.dto.ts`, `src/database/schema/users.schema.ts` si aparecen nuevos campos, migraciones. |
| Cambios esperados | Nuevas preferencias generales como timezone/locale/notification defaults si producto las confirma; `GET /settings/sections` puede exponer estructura de Settings Center. |
| Tests requeridos | Defaults correctos; validación DTO; backward compatibility de `preferredLanguage`. |
| Comandos de verificación | `npm run test:unit -- settings`; `npm run typecheck`; `npm run db:generate` si hay migración. |

---

## SV2-B06 — Modelo/diseño de providers Google/Apple

| Campo | Detalle |
|---|---|
| Objetivo | Crear modelo extensible de providers e integraciones globales del usuario. |
| Requisitos cubiertos | SV2-FUN-008, SV2-FUN-009, SV2-NFR-003. |
| Archivos/Módulos esperados | Nuevo `src/modules/integrations/`, schema DB para `integration_providers`, `provider_connections`, `provider_credentials`, migraciones. |
| Cambios esperados | Providers `google` y `apple` seed/configurados; metadata no-secret; estructura preparada para OAuth/OIDC. |
| Tests requeridos | Lista providers habilitados; provider disabled no se puede conectar; uniqueness usuario-provider-subject. |
| Comandos de verificación | `npm run test:unit -- integrations`; `npm run typecheck`; `npm run db:generate`. |

---

## SV2-B07 — OAuth connect/callback/disconnect flows

| Campo | Detalle |
|---|---|
| Objetivo | Implementar conexión y revocación global de providers. |
| Requisitos cubiertos | SV2-FUN-008, SV2-FUN-009, SV2-NFR-003, SV2-NFR-004. |
| Archivos/Módulos esperados | `src/modules/integrations/integrations.controller.ts`, services OAuth/OIDC, config, encrypted token repository, audit/logging. |
| Cambios esperados | `POST /integrations/providers/:provider/connect`, callback, disconnect; state/PKCE; cifrado de tokens; revocación provider-side cuando aplique. |
| Tests requeridos | State inválido falla; callback guarda connection; disconnect revoca; tokens no aparecen en logs/responses; Apple/Google config faltante produce error seguro. |
| Comandos de verificación | `npm run test:unit -- integrations`; `npm run typecheck`; suite integration con mocks OAuth si existe. |

---

## SV2-B08 — Grants/consent por app/provider

| Campo | Detalle |
|---|---|
| Objetivo | Permitir que el usuario autorice scopes de una conexión para una app instalada. |
| Requisitos cubiertos | SV2-FUN-010, SV2-FUN-011, SV2-NFR-004, SV2-NFR-005. |
| Archivos/Módulos esperados | `src/modules/integrations/`, `src/modules/settings/`, tabla `app_provider_grants`, tests. |
| Cambios esperados | Endpoints de grants bajo Settings/Integrations; validación de scopes; revocación por app sin borrar conexión global. |
| Tests requeridos | Grant requiere app instalada; scope no soportado falla; revocar grant bloquea runtime access; desconectar provider invalida grants asociados. |
| Comandos de verificación | `npm run test:unit -- integrations settings`; `npm run typecheck`. |

---

## SV2-B09 — Runtime access a integraciones autorizadas

| Campo | Detalle |
|---|---|
| Objetivo | Dar a apps una forma segura de usar conexiones autorizadas sin exponer refresh tokens crudos. |
| Requisitos cubiertos | SV2-FUN-007, SV2-FUN-010, SV2-NFR-003, SV2-NFR-005. |
| Archivos/Módulos esperados | `src/modules/integrations/`, posible token broker/internal API, `app-gateway` si media llamadas. |
| Cambios esperados | Core valida grant y entrega capacidad mínima: broker call, token short-lived o proxy controlado. Preferencia: no entregar refresh token a apps remotas. |
| Tests requeridos | App con grant accede; app sin grant falla; scopes se respetan; credenciales revocadas no se usan. |
| Comandos de verificación | `npm run test:unit -- integrations app-gateway`; `npm run typecheck`. |

---

## SV2-B10 — Tests, hardening y auditoría

| Campo | Detalle |
|---|---|
| Objetivo | Cerrar regresiones transversales de seguridad, permisos y documentación operativa. |
| Requisitos cubiertos | Todos como regresión transversal. |
| Archivos/Módulos esperados | Specs unit/integration; sanitizers; audit/logging; docs de operación OAuth/secrets. |
| Cambios esperados | Cobertura de flows completos; redaction de logs; auditoría connect/disconnect/grant/revoke; documentación de rotación de claves. |
| Tests requeridos | Sync → install → settings schema → update → runtime config; connect provider → grant app → revoke; pruebas negativas de cross-user/cross-app. |
| Comandos de verificación | `npm run test:unit`; `npm run test:integration`; `npm run typecheck`; `npm run lint`. |

---

## Orden recomendado

1. SV2-B00 — Documentación.
2. SV2-B01 — Persistencia de settings schema.
3. SV2-B02 — Discovery/list/detail.
4. SV2-B03 — Update/validación.
5. SV2-B04 — Runtime config.
6. SV2-B05 — System settings expansion.
7. SV2-B06 — Modelo Google/Apple providers.
8. SV2-B07 — OAuth connect/callback/disconnect.
9. SV2-B08 — Grants/consent por app.
10. SV2-B09 — Runtime access a integraciones.
11. SV2-B10 — Tests/hardening/auditoría.

## Notas de implementación

- No guardar tokens, API keys ni refresh tokens en `app_settings.settingsJson`.
- Persistir schemas antes de exponer updates; validar contra schemas persistidos, nunca contra schemas enviados por clientes.
- Mantener Core domain-agnostic: ejemplos de Google Calendar, Apple Sign-In, Finance o Fitness no deben volverse condiciones en Core.
- Bumps de versión: Core package cuando cambie contrato Core/app; system apps (`settings`, `app-store`) cuando cambien descriptors/capabilities; remote apps cuando cambien manifests/schemas.
- No correr build como verificación de docs-only; para implementación futura usar comandos indicados por batch.
