# App Version Policy — Diseño Técnico

## Resumen

Este cambio convierte el ciclo de vida de apps remotas en una política **latest-only**:

- El catálogo público expone una sola versión instalable por app: la última `available` por semver.
- `install`, `update` y `reinstall` dejan de aceptar selección manual de versión como contrato público.
- Core fuerza instalaciones activas a latest durante startup.
- Versiones antiguas se marcan como `deprecated`, no instalables pero ejecutables temporalmente.
- Versiones `blocked` no son instalables ni ejecutables.

## Estado actual

### Registry sync

`AppRegistryService.syncRegistry()`:

- upsertea `app_definitions` por `appId`.
- upsertea `app_versions` por `(appDefinitionId, version)`.
- siempre marca versiones sincronizadas como `available`.
- no depreca versiones viejas.

### Catálogo público

`AppRegistryService.listCatalogApps()`:

- hace join entre definitions y versions.
- no filtra por status.
- devuelve todas las versiones conocidas.

### Instalaciones

`AppInstallationsService.install(userId, appId, requestedVersion?)`:

- si `requestedVersion` existe, intenta instalar exactamente esa versión.
- si no existe, resuelve latest available.

`AppInstallationsService.update(userId, appId, requestedVersion?)`:

- si `requestedVersion` existe, intenta actualizar exactamente a esa versión.
- si no existe, resuelve latest available.

### Gateway

`AppGatewayService.resolveInstalledAppContext()` exige:

```ts
appVersions.status === APP_VERSION_STATUS.AVAILABLE
```

Esto hace que una instalación apuntando a una versión deprecated deje de funcionar inmediatamente.

## Diseño propuesto

## 1. Semántica de versión

Reinterpretar los estados existentes:

| Status | Instalable | Runnable vía Gateway | Descripción |
|--------|------------|----------------------|-------------|
| `available` | Sí | Sí | Latest estable de una app. |
| `deprecated` | No | Sí | Versión vieja, oculta del catálogo, útil para compatibilidad temporal. |
| `blocked` | No | No | Versión insegura/rota; no se puede usar. |

Esta semántica evita muerte súbita: **deprecated no significa apagada**, significa “no la elijas para nuevas instalaciones”.

## 2. Latest-only lifecycle API

### Contrato público

Mantener endpoints existentes:

- `POST /my/apps/:appId/install`
- `POST /my/apps/:appId/update`
- `POST /my/apps/:appId/reinstall`

Pero remover selección de versión como comportamiento soportado.

### Decisión recomendada

Si el body incluye `version`, devolver `400 Bad Request`.

Motivo: ignorarla silenciosamente es cómodo hoy pero genera deuda contractual. Si el usuario pide una versión y Core instala otra, el sistema miente. Mejor fallar explícito.

### Servicio

`install()` debe resolver:

```ts
const version = await this.resolveLatestAvailableVersion(definition.id);
```

`update()` debe resolver:

```ts
const targetVersion = await this.resolveLatestAvailableVersion(activeInstallation.definition.id);
```

`reinstall()` debe mantener la versión instalada o latest según decisión de producto. Para esta política se recomienda:

- `reinstall()` revalida la instalación actual si está en latest.
- si no está en latest, actualiza a latest como parte del reinstall.

## 3. Catálogo público latest-only

`listCatalogApps()` debe:

1. filtrar `appVersions.status === available`.
2. agrupar por app.
3. ordenar versiones por semver desc.
4. devolver solo la primera versión.

Para compatibilidad, conservar la shape actual:

```ts
interface CatalogAppView {
  versions: CatalogAppVersionView[]; // pero contiene máximo 1 item
}
```

Esto evita romper frontend inmediatamente.

## 4. Registry sync y deprecación

Separar sync de deprecación para controlar el orden.

### Sync

`syncRegistry()` sigue upserteando la versión declarada por registry/manifest como `available`.

### Deprecation

Agregar método explícito:

```ts
async deprecateNonLatestVersions(): Promise<DeprecatedVersionsResult>
```

Comportamiento:

- por cada appDefinition:
  - buscar versiones `available`.
  - ordenar semver desc.
  - conservar latest como `available`.
  - marcar el resto como `deprecated`.
- nunca tocar `blocked`.

Motivo: si deprecamos dentro de `syncRegistry()` antes de actualizar instalaciones, podemos romper Gateway para instalaciones antiguas.

## 5. Force update de instalaciones

Agregar método interno en `AppInstallationsService`:

```ts
async updateAllInstalledToLatest(): Promise<ForceUpdateInstalledAppsResult>
```

### Comportamiento

1. Consultar instalaciones activas.
2. Agrupar por `appDefinitionId`.
3. Resolver latest `available` por app.
4. Para cada instalación:
   - si ya apunta a latest → skip.
   - si apunta a versión vieja → update `appVersionId` a latest.
   - registrar auditoría con actor system.
5. Devolver reporte:

```ts
interface ForceUpdateInstalledAppsResult {
  scanned: number;
  updated: number;
  skippedLatest: number;
  skippedNoLatest: number;
  failed: number;
  failures: Array<{
    installationId: string;
    appId: string;
    reason: string;
  }>;
}
```

### Auditoría

Usar actor system si existe en el módulo de audit. Si no existe una abstracción adecuada, agregar evento estructurado/log como primer paso y dejar auditoría formal para batch separado.

## 6. Startup orchestration

Agregar servicio dedicado:

```ts
@Injectable()
export class AppVersionPolicyStartupService implements OnApplicationBootstrap {
  async onApplicationBootstrap(): Promise<void> {
    await this.appRegistryService.syncConfiguredSources();
    await this.appInstallationsService.updateAllInstalledToLatest();
    await this.appRegistryService.deprecateNonLatestVersions();
  }
}
```

### Orden obligatorio

```txt
sync registries
→ force-update active installations to latest
→ deprecate non-latest versions
```

No invertir. Deprecar antes de actualizar puede romper Gateway.

### Configuración futura

En V1 se puede dejar activo por defecto. Si hace falta flexibilidad:

```txt
APP_VERSION_POLICY_STARTUP_ENABLED=true
```

Pero no es imprescindible para el primer cambio.

## 7. Gateway semantics

Actualizar `AppGatewayService.resolveInstalledAppContext()` para permitir:

- `available`
- `deprecated`

Bloquear solo:

- `blocked`

El filtro actual por `available` debe cambiar para evitar que una deprecación deje instalaciones existentes sin servicio.

Conceptualmente:

```ts
appVersions.status !== APP_VERSION_STATUS.BLOCKED
```

Con Drizzle conviene expresar explícitamente:

```ts
inArray(appVersions.status, [
  APP_VERSION_STATUS.AVAILABLE,
  APP_VERSION_STATUS.DEPRECATED
])
```

## 8. Endpoint admin opcional

Además del startup, conviene agregar operación admin manual:

```txt
POST /app-store/force-update-installed-apps
```

O incluirlo como parte de:

```txt
POST /app-store/sync
```

Recomendación inicial: mantener sync existente sin side effects sorpresa y agregar endpoint explícito solo si el batch lo necesita. Startup ya cubre el caso principal.

## Impacto en base de datos

No requiere nuevas tablas.

Usa campos existentes:

- `app_versions.status`
- `app_installations.app_version_id`

Podría requerir migración únicamente si se agrega índice o constraint nuevo, pero no es necesario para V1.

## Impacto en frontend

- El selector de versiones deja de tener sentido.
- El catálogo mantiene `versions[]`, pero con un solo item.
- El frontend puede mostrar solo “Install” / “Update” sin selector.

## Tests

### Unitarios

`AppInstallationsService`:

- instala latest aunque existan versiones viejas.
- rechaza body con `version` si se implementa validación strict.
- actualiza siempre a latest.
- force-update actualiza instalaciones viejas y omite latest.

`AppRegistryService`:

- catálogo devuelve solo latest.
- depreca no-latest.
- no toca blocked.

`AppGatewayService`:

- permite available.
- permite deprecated.
- bloquea blocked.

### Integración

Escenario completo:

1. Sync app `1.0.0`.
2. Instalar app.
3. Sync app `1.1.0`.
4. Ejecutar startup policy.
5. Verificar:
   - instalación apunta a `1.1.0`.
   - `1.0.0` queda deprecated.
   - catálogo muestra solo `1.1.0`.
   - gateway inyecta `x-meshflow-app-version: 1.1.0`.

## Decisiones

| Tema | Decisión |
|------|----------|
| Multi-version backend | No soportado como objetivo operativo de V1. |
| Version selection | Eliminada del contrato público. |
| Old versions | Deprecated, no instalables, runnable temporalmente. |
| Force update | En startup del Core. |
| Catálogo | Solo latest visible. |
| Gateway | Bloquea solo `blocked`. |
