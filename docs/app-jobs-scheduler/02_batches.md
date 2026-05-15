# MeshFlow Core — Batches App Jobs Scheduler

Este documento planifica los batches B13-B17 para implementar App Jobs Scheduler. Ningún ítem está marcado como completo hasta tener implementación y tests.

---

## B13 — Contrato de manifest y validación

### Objetivo

Agregar el contrato top-level `jobs` al manifest de apps remotas manteniendo validación AJV estricta y compatibilidad con manifests existentes.

### Requisitos cubiertos

- JOB-MAN-001
- JOB-MAN-002
- JOB-MAN-003
- JOB-MAN-004
- JOB-CI-002
- JOB-CORE-001

### Archivos/módulos esperados

- `src/modules/app-manifest/app-manifest.schema.ts`
- Tests unitarios de manifest existentes o nuevos en el módulo correspondiente
- Fixtures de manifest válidos/invalidos si el proyecto ya usa ese patrón

### Tests requeridos

- Manifest sin `jobs` sigue siendo válido.
- Manifest con `jobs` válido pasa validación.
- Manifest con campos desconocidos en `jobs` falla.
- Manifest con endpoint/método inválido falla.
- Manifest con campos de dominio específico no aceptados falla si no pertenecen al contrato genérico.

### Comandos de verificación

```bash
npm run lint
npm run typecheck
npm run test:unit
```

---

## B14 — Persistencia de definiciones de jobs

### Objetivo

Crear `app_job_definitions` y persistir definiciones derivadas del manifest durante registry sync de forma transaccional.

### Requisitos cubiertos

- JOB-MAN-005
- JOB-RUN-001
- JOB-CI-001
- JOB-CORE-001

### Archivos/módulos esperados

- `src/database/schema/*`
- Migración Drizzle correspondiente
- `src/modules/app-registry/*`
- Nuevo módulo/repositorio de app jobs si aplica
- Tests de integración DB-gated

### Tests requeridos

- Registry sync persiste definiciones de jobs para una versión.
- Registry sync reemplaza/actualiza definiciones al cambiar manifest versionado según política final.
- Registry sync falla transaccionalmente si una definición inválida llega al punto de persistencia.
- Índice único impide duplicar `job_key` dentro de la misma versión.

### Comandos de verificación

```bash
npm run lint
npm run typecheck
RUN_DATABASE_INTEGRATION_TESTS=true npm run test:integration
```

---

## B15 — Runs, idempotencia y concurrencia

### Objetivo

Crear `app_job_runs`, estados mínimos y barreras de duplicación por definición, instalación y ventana/run key.

### Requisitos cubiertos

- JOB-SCHED-003
- JOB-SCHED-004
- JOB-RUN-002
- JOB-RUN-003
- JOB-RUN-004
- JOB-CI-001
- JOB-CI-003

### Archivos/módulos esperados

- `src/database/schema/*`
- Migración Drizzle correspondiente
- Repositorio/servicio de runs dentro del módulo app jobs
- Tests de integración DB-gated

### Tests requeridos

- Se crea una run con estado inicial esperado.
- La transición `running` → `succeeded` persiste timestamps.
- La transición `running` → `failed` persiste error sanitizado.
- Dos inserts con misma `run_key` para definición/instalación no crean duplicados.
- Una respuesta remota completa no se persiste por defecto.

### Comandos de verificación

```bash
npm run lint
npm run typecheck
RUN_DATABASE_INTEGRATION_TESTS=true npm run test:integration
```

---

## B16 — Endpoint admin de ejecución manual

### Objetivo

Exponer un endpoint admin para ejecutar manualmente un job sobre una instalación activa, reutilizando patrones de headers, request id, sanitización y errores remotos.

### Requisitos cubiertos

- JOB-SCHED-001
- JOB-SEC-001
- JOB-SEC-002
- JOB-SEC-003
- JOB-SEC-004
- JOB-OBS-001
- JOB-OBS-002
- JOB-OBS-003
- JOB-CORE-001

### Archivos/módulos esperados

- Nuevo `AppJobsModule` o módulo equivalente
- Controller admin para ejecución manual
- Servicio HTTP remoto reutilizando/extrayendo patrones del Gateway
- Servicios de audit/event existentes
- DTOs/OpenAPI si corresponde al patrón actual

### Tests requeridos

- Usuario no admin recibe `FORBIDDEN`.
- Admin puede disparar job de instalación activa.
- Instalación inactiva o versión no disponible rechaza ejecución.
- La llamada remota incluye headers MeshFlow requeridos.
- Errores remotos se sanitizan antes de persistir/loguear.
- Se emiten audit/event logs para inicio y fin.

### Comandos de verificación

```bash
npm run lint
npm run typecheck
npm run test:unit
RUN_DATABASE_INTEGRATION_TESTS=true npm run test:integration
```

---

## B17 — Scheduler loop básico y endurecimiento operacional

### Objetivo

Agregar un loop básico para ejecuciones programadas y cerrar huecos operacionales: locks mínimos, observabilidad, retries/skip según decisión y documentación de operación.

### Requisitos cubiertos

- JOB-SCHED-002
- JOB-SCHED-003
- JOB-SCHED-004
- JOB-OBS-001
- JOB-OBS-002
- JOB-OBS-003
- JOB-CI-001
- JOB-CI-003
- JOB-CORE-001

### Archivos/módulos esperados

- Servicio scheduler dentro de App Jobs
- Configuración de intervalo/enablement por env si aplica
- Queries para detectar definiciones vencidas por instalación activa
- Tests DB-gated de vencimiento e idempotencia
- Documentación operativa mínima si se habilita por configuración

### Tests requeridos

- El loop detecta una definición vencida y crea run programada.
- El loop no crea runs para jobs disabled.
- El loop no crea runs para instalaciones inactivas.
- Dos iteraciones concurrentes no duplican la misma ventana.
- Errores remotos no detienen el loop completo.

### Comandos de verificación

```bash
npm run lint
npm run typecheck
npm run test:unit
RUN_DATABASE_INTEGRATION_TESTS=true npm run test:integration
```
