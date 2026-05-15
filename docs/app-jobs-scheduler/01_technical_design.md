# MeshFlow Core — Diseño Técnico App Jobs Scheduler

## 1. Resumen de arquitectura

El App Jobs Scheduler agrega una capacidad genérica al Core para coordinar trabajos declarados por apps remotas.

```txt
Registry remoto
  → manifest.json con jobs[]
  → App Registry Sync
  → app_versions.manifest_json + app_job_definitions

Admin / Scheduler Loop
  → App Jobs Module
  → app_job_runs
  → Remote App Backend
  → audit_logs / event_logs
```

El Core conserva la responsabilidad de validación, persistencia, autorización, idempotencia, auditoría y transporte HTTP. La app remota conserva la lógica de negocio del job.

---

## 2. Contrato propuesto de manifest

El manifest incorpora un arreglo top-level opcional `jobs`.

```json
{
  "jobs": [
    {
      "id": "daily-sync",
      "name": "Sincronización diaria",
      "description": "Ejecuta una tarea remota declarada por la app",
      "enabled": true,
      "trigger": {
        "type": "cron",
        "expression": "0 6 * * *",
        "timezone": "UTC"
      },
      "remote": {
        "method": "POST",
        "path": "/jobs/daily-sync/run"
      },
      "concurrency": {
        "policy": "skip-if-running"
      },
      "timeoutMs": 30000
    }
  ]
}
```

Reglas propuestas:

| Campo | Regla |
|---|---|
| `id` | Identificador estable dentro de la app/version |
| `name` | Nombre visible para admin/operación |
| `description` | Texto opcional sin semántica de negocio para Core |
| `enabled` | Si es `false`, el Core persiste pero no programa automáticamente |
| `trigger.type` | `manual`, `cron` o `interval` según decisión final |
| `remote.method` | Inicialmente `POST`; otros métodos requieren justificación |
| `remote.path` | Path relativo dentro del backend remoto de la app |
| `concurrency.policy` | Política genérica, no dependiente de dominio |
| `timeoutMs` | Límite opcional acotado por máximos Core |

La validación debe seguir el patrón estricto de `src/modules/app-manifest/app-manifest.schema.ts`: tipos explícitos, `additionalProperties: false` y errores consumibles por registry sync.

---

## 3. Modelo de datos propuesto

### 3.1. `app_job_definitions`

| Columna | Propósito |
|---|---|
| `id` | PK interno |
| `app_id` | App propietaria |
| `app_version_id` | Versión de manifest que declaró el job |
| `job_key` | `jobs[].id` estable |
| `name` / `description` | Metadata operativa |
| `enabled` | Estado declarado |
| `trigger_json` | Contrato de scheduling validado |
| `remote_json` | Método/path remoto validado |
| `concurrency_json` | Política de concurrencia |
| `timeout_ms` | Timeout efectivo |
| `created_at` / `updated_at` | Auditoría técnica |

Índice único sugerido: `(app_version_id, job_key)`.

### 3.2. `app_job_runs`

| Columna | Propósito |
|---|---|
| `id` | PK interno |
| `app_job_definition_id` | Definición ejecutada |
| `app_installation_id` | Instalación objetivo |
| `user_id` | Usuario dueño de la instalación |
| `app_id` / `app_version_id` | Snapshot de correlación |
| `status` | `pending`, `running`, `succeeded`, `failed`, `skipped` |
| `triggered_by` | `admin`, `scheduler` o `system` |
| `scheduled_for` | Momento planificado o ventana manual |
| `run_key` | Clave única de idempotencia |
| `request_id` | Correlación remota |
| `started_at` / `finished_at` | Duración |
| `remote_status_code` | Código HTTP remoto si aplica |
| `error_code` / `error_message` | Error sanitizado |
| `created_at` / `updated_at` | Auditoría técnica |

Índice único sugerido: `(app_job_definition_id, app_installation_id, run_key)`.

---

## 4. Flujo de ejecución manual

```txt
Admin → POST /admin/app-jobs/:jobDefinitionId/installations/:installationId/run
  → Admin guard
  → Validar definición activa + instalación activa + versión disponible
  → Calcular run_key para ventana manual
  → Insertar app_job_runs pending/running con unique guard
  → Llamar remote app
  → Actualizar run succeeded/failed/skipped
  → Emitir audit/event logs
```

Si el unique guard detecta una ejecución equivalente activa o ya creada, el Core debe responder con conflicto o devolver la run existente según decisión de API final.

---

## 5. Flujo programado futuro

```txt
Scheduler Loop
  → Buscar definiciones enabled con trigger vencido
  → Expandir por instalaciones activas compatibles
  → Calcular scheduled_for/window + run_key
  → Insertar run de forma idempotente
  → Ejecutar igual que el flujo manual
```

El loop debe ser posterior a persistencia y manual run. Para múltiples instancias del Core, la inserción única en DB será la primera barrera; locks explícitos pueden agregarse si aparecen carreras no cubiertas.

---

## 6. Contrato de llamada remota y headers

La llamada remota debe alinear su contrato con el Gateway existente.

Headers requeridos:

| Header | Valor |
|---|---|
| `x-meshflow-user-id` | Usuario dueño de la instalación |
| `x-meshflow-installation-id` | Instalación objetivo |
| `x-meshflow-app-id` | App remota |
| `x-meshflow-request-id` | Correlación única por run |
| `x-meshflow-app-version` | Versión instalada/ejecutada |

Payload sugerido:

```json
{
  "runId": "uuid",
  "jobId": "daily-sync",
  "triggeredBy": "admin",
  "scheduledFor": "2026-05-15T12:00:00.000Z"
}
```

El Core no debe incluir secrets de usuario ni credenciales internas en el payload. Si se requiere autenticación de servicio, debe reutilizar el mecanismo ya aprobado para apps remotas o definirse explícitamente antes de implementación.

---

## 7. Idempotencia y concurrencia

Estrategia inicial:

| Caso | Regla |
|---|---|
| Manual run | `run_key = manual:{jobDefinitionId}:{installationId}:{request/window}` |
| Scheduled run | `run_key = scheduled:{jobDefinitionId}:{installationId}:{scheduledFor/window}` |
| Duplicado exacto | La unique constraint evita dos runs equivalentes |
| Run ya `running` | Política `skip-if-running` registra `skipped` o rechaza según contrato final |
| Reintento manual explícito | Debe generar nueva ventana/request id o una acción de retry diferenciada |

La DB es la fuente de verdad para evitar carreras; la lógica de aplicación debe tratar conflictos como resultado esperado, no como error inesperado.

---

## 8. Errores, sanitización y observabilidad

- Los errores remotos deben mapearse a códigos internos como `REMOTE_APP_UNAVAILABLE`, `REMOTE_JOB_FAILED` o `CONFLICT`.
- `error_message` debe sanitizar JWTs, cookies, service tokens, URLs de DB y campos `password`, `secret`, `token`.
- No se deben persistir response bodies completos por defecto.
- Cada transición importante debe emitir audit/event log: run creado, run iniciado, run finalizado, run fallido o run omitido.
- Los logs deben incluir `requestId`, `appId`, `installationId`, `jobDefinitionId` y `runId` cuando existan.

---

## 9. Estrategia de testing

| Área | Tests |
|---|---|
| Manifest | Unit tests de AJV para `jobs` válido, inválido y campos extra |
| Registry sync | Integration DB-gated para persistir definiciones transaccionalmente |
| Manual run | Integration DB-gated con remote HTTP mock/controlado |
| Concurrencia | Integration DB-gated verificando unique constraint y conflicto esperado |
| Sanitización | Unit tests reutilizando o extrayendo utilidades existentes |
| Auditoría/eventos | Integration o unit según servicios actuales |

Comandos esperados:

```bash
npm run lint
npm run typecheck
npm run test:unit
RUN_DATABASE_INTEGRATION_TESTS=true npm run test:integration
```

---

## 10. Alternativas consideradas

| Alternativa | Ventaja | Desventaja | Decisión |
|---|---|---|---|
| Jobs dentro de `automations` existente | Reusa un concepto ya presente | V1 dejó automatizaciones explícitamente fuera de ejecución; nombre puede sesgar a dominio | No inicial |
| Tabla única `app_jobs` con runs embebidos JSONB | Menos tablas | Peor auditoría, queries y control de concurrencia | Rechazada |
| Scheduler externo desde el día uno | Escala mejor | Mayor complejidad operacional prematura | Diferir |
| Ejecutar lógica en Core mediante plugins | Menor latencia | Rompe aislamiento y seguridad | Rechazada |
| Crear headers nuevos para jobs | Contrato especializado | Duplica modelo de seguridad y observabilidad | Rechazada; reutilizar Gateway |
