# Settings V2.0 — PRD

## Contexto

Settings V2.0 transforma `settings` en una app tipo ajustes de teléfono: un lugar único para preferencias generales, apps instaladas e integraciones externas. Core debe seguir siendo **domain-agnostic**: Finance, Fitness u otras apps pueden aparecer como ejemplos, pero Core no debe conocer reglas de dominio específicas.

La dirección ya existe en el contrato de apps: las apps `system-core` y `remote-service` declaran `settings.schema`; Settings debe descubrir esas capacidades desde descriptores/manifests, no por hardcoding.

## Objetivos

| ID | Objetivo |
|----|----------|
| SV2-OBJ-001 | Exponer un **Settings Center** para preferencias generales de usuario/sistema. |
| SV2-OBJ-002 | Exponer una sección **Apps** con settings autodetectados de apps instaladas. |
| SV2-OBJ-003 | Persistir y validar valores de settings no-secret contra el schema de la app. |
| SV2-OBJ-004 | Exponer un endpoint runtime para que cada app lea su configuración efectiva. |
| SV2-OBJ-005 | Exponer un **Integrations Center** para conexiones globales de usuario a proveedores externos. |
| SV2-OBJ-006 | Modelar grants/consentimientos por app para usar providers/scopes conectados por el usuario. |
| SV2-OBJ-007 | Incluir Google y Apple como providers planificados, manteniendo un modelo extensible. |

## No objetivos

| ID | No objetivo | Motivo |
|----|-------------|--------|
| SV2-NO-001 | Implementar UI final | Este plan define contratos backend/Core. |
| SV2-NO-002 | Guardar OAuth tokens, API keys o secretos en `app_settings.settingsJson` | `settingsJson` queda reservado para preferencias no-secret. |
| SV2-NO-003 | Hardcodear settings de Finance/Fitness/etc. | Settings descubre schemas; Core no entiende dominio. |
| SV2-NO-004 | Implementar todos los providers OAuth en el primer batch | Google/Apple se planifican; el diseño debe permitir más providers. |
| SV2-NO-005 | Resolver vault/KMS productivo completo de una vez | Se documentan requisitos de cifrado, rotación y revocación para implementación incremental. |

## User stories

| ID | Historia |
|----|----------|
| SV2-US-001 | Como usuario, quiero abrir Settings y ver preferencias generales como idioma o timezone. |
| SV2-US-002 | Como usuario, quiero ver mis apps instaladas y entrar a la configuración de cada una. |
| SV2-US-003 | Como usuario, quiero que Settings muestre opciones de una app sin que Core tenga código específico para esa app. |
| SV2-US-004 | Como app remota, quiero declarar mi settings schema en mi manifest para que Core lo sincronice y valide. |
| SV2-US-005 | Como app runtime, quiero leer mis settings efectivos desde Core sin recibir secretos OAuth crudos. |
| SV2-US-006 | Como usuario, quiero conectar mi cuenta Google o Apple una vez en Integrations Center. |
| SV2-US-007 | Como usuario, quiero consentir qué app puede usar qué provider y scopes. |
| SV2-US-008 | Como usuario, quiero revocar una conexión o grant sin romper otros settings no relacionados. |

## Requisitos funcionales

| ID | Requisito | Prioridad | Criterio de aceptación |
|----|-----------|-----------|------------------------|
| SV2-FUN-001 | Settings Center MUST listar settings generales soportados por Core. | Must | `GET /settings/me` sigue funcionando y puede expandirse con nuevos campos. |
| SV2-FUN-002 | Settings MUST listar apps instaladas configurables. | Must | Solo aparecen apps instaladas por el usuario con schema disponible. |
| SV2-FUN-003 | Registry sync MUST persistir el settings schema resuelto de cada versión de app. | Must | El schema queda disponible aunque el manifest remoto cambie o no esté alcanzable. |
| SV2-FUN-004 | Settings MUST exponer detalle de schema + valores actuales por app instalada. | Must | `GET /settings/apps/:appId` devuelve metadata, schema y `settingsJson` del usuario. |
| SV2-FUN-005 | Updates de app settings MUST validarse con JSON Schema/AJV. | Must | Payload inválido devuelve 400 con errores estructurados. |
| SV2-FUN-006 | `app_settings.settingsJson` MUST almacenar solo preferencias no-secret. | Must | Tokens, API keys, refresh tokens y client secrets son rechazados o no modelados ahí. |
| SV2-FUN-007 | App runtime config MUST tener endpoint separado. | Must | Una app puede leer valores efectivos sin depender del contrato visual de Settings. |
| SV2-FUN-008 | Integrations Center MUST listar providers soportados y conexiones del usuario. | Must | Google y Apple aparecen como providers planificados/configurados cuando estén habilitados. |
| SV2-FUN-009 | Core MUST modelar conexiones globales usuario-provider. | Must | Una conexión Google/Apple pertenece al usuario, no a una app específica. |
| SV2-FUN-010 | Core MUST modelar grants por app/provider/scopes. | Must | Una app solo usa scopes consentidos para esa instalación/usuario. |
| SV2-FUN-011 | Revocar grants MUST no borrar la conexión global salvo que el usuario desconecte el provider. | Must | Revocación por app y desconexión global son operaciones separadas. |

## Requisitos no funcionales y seguridad

| ID | Requisito | Prioridad | Criterio de aceptación |
|----|-----------|-----------|------------------------|
| SV2-NFR-001 | Core MUST seguir siendo domain-agnostic. | Must | No hay lógica Finance/Fitness-specific en Settings. |
| SV2-NFR-002 | Settings schemas SHOULD ser versionados por app version. | Should | Cambiar manifest/schema requiere bump de versión de app. |
| SV2-NFR-003 | Secrets MUST almacenarse en módulo dedicado con cifrado en reposo. | Must | OAuth tokens quedan fuera de `app_settings`. |
| SV2-NFR-004 | Provider connections MUST soportar revocación, rotación y auditoría. | Must | Eventos connect/disconnect/grant/revoke quedan trazables. |
| SV2-NFR-005 | Runtime config MUST aplicar autorización por instalación/app. | Must | Una app no puede leer settings de otra app ni de otro usuario. |
| SV2-NFR-006 | Validación MUST usar allowlist de schemas persistidos. | Must | Core no valida contra schemas enviados por el cliente. |

## Flujos esperados

### Settings Center

1. Usuario abre Settings.
2. Core devuelve secciones generales (`profile`, `localization`, futuras preferencias del sistema).
3. El usuario actualiza campos soportados; Core valida DTOs propios.

### Apps en Settings

1. Usuario entra a Apps.
2. Core lista instalaciones activas con schema persistido.
3. Usuario abre una app; Core devuelve schema + valores actuales no-secret.
4. Usuario guarda cambios; Core valida con AJV y actualiza `app_settings.settingsJson`.

### Integrations Center

1. Usuario ve providers soportados (`google`, `apple`, futuros providers).
2. Usuario conecta un provider mediante OAuth/OIDC.
3. Core guarda tokens/metadata en tablas dedicadas, cifradas, nunca en `app_settings`.
4. Una app solicita scopes; usuario aprueba grant por app/provider/scopes.
5. La app accede a capacidades autorizadas mediante Core o token broker, no leyendo refresh tokens crudos.

## Riesgos

| Riesgo | Impacto | Mitigación |
|--------|---------|------------|
| Mezclar settings con secretos | Alto | Separar tablas y APIs; validaciones y documentación explícita. |
| Schemas remotos cambian sin version bump | Medio/Alto | Persistir schema en sync y exigir versionado semver de manifests. |
| Apps reciben tokens demasiado amplios | Alto | Grants por app/provider/scopes, auditoría y principio de menor privilegio. |
| Endpoint runtime expone settings de otra app | Alto | Resolver app por instalación/token/contexto, no por input confiado. |
| Core termina con lógica de dominio | Medio | Contratos genéricos, ejemplos no normativos. |

## Métricas de éxito

- Settings lista apps configurables sin hardcoding.
- Writes inválidos fallan con errores de schema claros.
- Ningún secreto termina en `app_settings.settingsJson`.
- Google/Apple quedan representados por un modelo extensible de providers/connections/grants.
- Apps pueden leer config efectiva por endpoint runtime separado.

## Preguntas abiertas

| ID | Pregunta | Decisión propuesta |
|----|----------|--------------------|
| SV2-OPEN-001 | ¿Runtime config debe ser `GET /apps/:appId/config` o endpoint bajo gateway/internal? | Preferir contrato público autenticado por app context; ver tradeoffs en diseño. |
| SV2-OPEN-002 | ¿Core entrega tokens delegados o actúa como broker para llamadas a providers? | Preferir broker/short-lived access por seguridad; evitar refresh tokens a apps. |
| SV2-OPEN-003 | ¿Dónde vive el schema UI específico si JSON Schema no alcanza? | Extender schema con metadata UI no-secret y validada, manteniendo JSON Schema como fuente de verdad. |
