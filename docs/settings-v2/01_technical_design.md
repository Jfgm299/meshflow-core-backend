# Settings V2.0 — Diseño Técnico

## Resumen

Settings V2.0 separa cinco conceptos que no deben mezclarse:

| Concepto | Dueño | Storage propuesto | Uso |
|----------|-------|-------------------|-----|
| Settings schema | App descriptor/manifest | Nueva persistencia por app version | Render/validación de opciones configurables. |
| Settings values | Usuario + app | `app_settings.settingsJson` | Preferencias no-secret. |
| Credentials/secrets | Integrations/secret module | Tablas dedicadas cifradas | OAuth tokens, API keys, refresh tokens. |
| Provider connections | Usuario + provider | `provider_connections` | Cuenta Google/Apple/etc conectada globalmente. |
| Per-app grants | Usuario + app + provider | `app_provider_grants` | Consentimiento de scopes por app. |

## Estado actual relevante

- `settings` expone `GET/PATCH /settings/me` para `preferredLanguage`.
- `app_settings.settingsJson` existe por `(userId, appDefinitionId)` y hoy debe mantenerse para preferencias no-secret.
- Manifests `remote-service` y descriptores `system-core` declaran `settings.schema` como referencia, pero Core todavía no persiste ni sirve el schema resuelto.
- `AppManifestService` ya usa AJV para validar manifests y resuelve collection schemas durante sync.

## Arquitectura propuesta

```txt
Manifest/Descriptor ──sync──> App schema persistence
                                 │
Settings Center ────────────────┼──> schema + user values
Apps runtime ───────────────────┘──> effective config endpoint

Integrations Center ──> provider connections ──> encrypted token store
        │                         │
        └──────── app grants/scopes┘
```

Settings queda como fachada de lectura/escritura para usuario. Registry/Core Apps quedan como fuente de schemas. Integrations queda como módulo separado para credenciales y consentimientos.

## Decisiones

| Tema | Decisión | Alternativa | Motivo |
|------|----------|-------------|--------|
| Schema | Persistir schema resuelto por `appVersionId`. | Leer remoto en cada request. | Evita fragilidad, permite auditoría/versionado y validación estable. |
| Values | Reusar `app_settings.settingsJson` solo para no-secret. | Crear tabla nueva para todo. | Ya existe ownership usuario/app; el límite importante es no guardar secretos. |
| Secrets | Nuevo módulo/tablas de integrations con cifrado. | Guardar tokens en settings. | Separación de responsabilidades y menor riesgo. |
| Runtime config | Endpoint separado de Settings UI. | Apps consumen `GET /settings/apps/:appId`. | UI schema y runtime config evolucionan distinto. |
| Providers | Catálogo extensible (`google`, `apple`, futuros). | Enum cerrado solo Google/Apple. | Google/Apple son primeros providers, no el modelo completo. |

## Modelo de datos propuesto

### Settings schema

Agregar tabla sugerida:

```txt
app_settings_schemas
- id uuid pk
- app_version_id uuid fk app_versions(id) unique
- schema_url text not null
- schema_json jsonb not null
- schema_hash text null
- created_at / updated_at
```

Registry sync debe resolver `manifest.settings.schema` como hoy resuelve collections, validar que sea JSON object y persistirlo. Para `system-core`, Core puede resolver `internal://settings/settings.schema.json` desde descriptors internos.

### Settings values

Mantener:

```txt
app_settings
- user_id
- app_definition_id
- settings_json jsonb -- solo preferencias no-secret
```

No guardar tokens, API keys, OAuth codes, refresh tokens, client secrets ni passwords. Si una app necesita conectar Google Calendar, por ejemplo, guarda preferencias como `defaultCalendarId`; la autorización vive en Integrations.

### Integrations

Tablas sugeridas:

```txt
integration_providers
- id uuid pk
- provider_key text unique -- google, apple
- display_name text
- auth_type text -- oauth2, oidc
- config_json jsonb -- metadata no-secret: scopes disponibles, URLs, flags
- status text -- enabled, disabled

provider_connections
- id uuid pk
- user_id uuid fk users(id)
- provider_id uuid fk integration_providers(id)
- provider_subject text
- account_label text
- status text -- connected, revoked, expired
- connected_at / revoked_at / updated_at

provider_credentials
- id uuid pk
- connection_id uuid fk provider_connections(id)
- encrypted_access_token text null
- encrypted_refresh_token text null
- scopes jsonb
- expires_at timestamp null
- key_version text
- rotated_at / revoked_at / updated_at

app_provider_grants
- id uuid pk
- user_id uuid fk users(id)
- app_definition_id uuid fk app_definitions(id)
- provider_connection_id uuid fk provider_connections(id)
- scopes jsonb
- status text -- granted, revoked
- granted_at / revoked_at / updated_at
```

## Endpoints propuestos

### Settings Center

| Método | Ruta | Uso |
|--------|------|-----|
| `GET` | `/settings/me` | Preferencias generales actuales. |
| `PATCH` | `/settings/me` | Actualiza preferencias generales soportadas. |
| `GET` | `/settings/sections` | Devuelve secciones: general, apps, integrations. |

### App settings discovery

| Método | Ruta | Uso |
|--------|------|-----|
| `GET` | `/settings/apps` | Lista apps instaladas con metadata de configurabilidad. |
| `GET` | `/settings/apps/:appId` | Devuelve schema persistido + valores actuales del usuario. |
| `PATCH` | `/settings/apps/:appId` | Valida payload contra schema y guarda `settingsJson`. |

### Runtime config

| Método | Ruta | Uso |
|--------|------|-----|
| `GET` | `/apps/:appId/config` | App instalada lee valores efectivos no-secret. |

Tradeoff: `GET /apps/:appId/config` es simple para clientes, pero debe autenticar fuertemente el contexto de app/usuario. Alternativa más segura para apps remotas: endpoint interno/gateway (`/app-gateway/:appId/config` o token service) que derive `appId` del service token y no confíe solo en el path.

### Integrations Center

| Método | Ruta | Uso |
|--------|------|-----|
| `GET` | `/integrations/providers` | Lista Google, Apple y providers habilitados futuros. |
| `GET` | `/integrations/connections` | Lista conexiones del usuario. |
| `POST` | `/integrations/providers/:provider/connect` | Inicia OAuth/OIDC. |
| `GET` | `/integrations/providers/:provider/callback` | Completa OAuth/OIDC. |
| `DELETE` | `/integrations/connections/:connectionId` | Desconecta/revoca provider global. |
| `GET` | `/settings/apps/:appId/integrations` | Grants requeridos/actuales de una app. |
| `POST` | `/settings/apps/:appId/integrations/:provider/grants` | Concede scopes. |
| `DELETE` | `/settings/apps/:appId/integrations/:provider/grants/:grantId` | Revoca grant de app. |

## Validación con JSON Schema/AJV

1. Registry sync resuelve y persiste `settings.schema`.
2. Core compila schema con AJV al validar writes; puede cachear por `appVersionId + schema_hash`.
3. `PATCH /settings/apps/:appId` valida contra el schema persistido de la versión instalada/latest policy vigente.
4. El schema debe usar `additionalProperties: false` cuando la app quiera contrato estricto.
5. Core debe rechazar campos marcados o detectados como secretos si se define vocabulario interno (`x-meshflow-secret: true` debería pertenecer a Integrations, no a settings values).

## Versioning

- Cambiar el contrato de manifest para settings schema persistence implica bump de Core package version.
- Cambiar descriptor de `settings` o `app-store` implica bump del system app version compartido.
- Remote apps deben bump de manifest/package version cuando cambie su `settings.schema` de forma relevante.
- `system-core` sigue usando descriptores internos; `remote-service` sigue usando manifests remotos.

## Seguridad OAuth/secrets

- Cifrar tokens en reposo con envelope encryption/KMS o clave versionada local como etapa inicial.
- Nunca loguear tokens/codes; sanitizar errores de provider.
- Guardar `key_version` para rotación y re-encriptado.
- Revocación global debe revocar grants dependientes o marcarlos inválidos.
- Auditoría mínima: connect, callback success/failure, refresh, disconnect, grant, revoke.
- Apps no deberían recibir refresh tokens crudos; preferir broker/Core-mediated calls o access tokens short-lived con scopes mínimos.

## Tests esperados

| Layer | Qué probar |
|-------|------------|
| Unit | Validación AJV de settings, rechazo de payload inválido, separación secrets/settings. |
| Integration | Sync persiste schema; Settings lista apps instaladas; update guarda valores. |
| Security | App A no lee config de App B; grants revocados no autorizan provider. |

## Preguntas abiertas

- ¿El runtime config endpoint debe estar bajo controlador público o gateway derivando app identity?
- ¿Se implementa token broker antes de entregar cualquier access token a apps remotas?
- ¿Qué vocabulario UI se acepta dentro del JSON Schema sin acoplar Core a un frontend concreto?
