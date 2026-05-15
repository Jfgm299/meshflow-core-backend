# MeshFlow Core — PRD App Jobs Scheduler

## 1. Propósito

Definir el alcance funcional y técnico del primer Scheduler de trabajos declarados por apps remotas en MeshFlow Core.

El Core debe poder leer trabajos declarados en el manifest de una app, persistir sus definiciones, registrar ejecuciones y disparar llamadas remotas controladas. La lógica de negocio pertenece siempre a cada app remota: el Core solo coordina, audita y protege la ejecución.

---

## 2. Objetivos de producto

| ID | Objetivo |
|---|---|
| OBJ-JOB-001 | Permitir que apps instaladas declaren trabajos ejecutables por Core |
| OBJ-JOB-002 | Habilitar ejecuciones manuales administradas como primera puerta de entrada |
| OBJ-JOB-003 | Preparar el camino para ejecuciones programadas sin acoplarse a dominios específicos |
| OBJ-JOB-004 | Dar trazabilidad básica de estado, errores y auditoría de cada ejecución |

## 3. Objetivos técnicos

| ID | Objetivo |
|---|---|
| TECH-JOB-001 | Extender la validación estricta AJV del manifest con un contrato `jobs` genérico |
| TECH-JOB-002 | Persistir definiciones de jobs por app/version y ejecuciones por instalación |
| TECH-JOB-003 | Reutilizar patrones existentes de gateway: headers, request id, sanitización y errores remotos |
| TECH-JOB-004 | Evitar duplicados y concurrencia insegura con claves de ejecución idempotentes |
| TECH-JOB-005 | Cubrir persistencia y flujos críticos con tests de integración gated por DB |

---

## 4. No objetivos

| ID | Fuera de alcance | Motivo |
|---|---|---|
| NO-JOB-001 | Implementar lógica de Finance, Flights u otra app concreta | El Core debe ser domain-agnostic |
| NO-JOB-002 | Ejecutar código de apps dentro del proceso Core | Riesgo de seguridad y acoplamiento |
| NO-JOB-003 | Crear un segundo modelo de seguridad para llamadas remotas | Ya existen patrones de gateway reutilizables |
| NO-JOB-004 | Implementar scheduler distribuido avanzado en el primer batch | Primero se requiere contrato, persistencia y ejecución manual segura |
| NO-JOB-005 | Exponer edición dinámica de jobs desde UI | La fuente de verdad inicial es el manifest versionado |

---

## 5. Principios arquitectónicos

| Principio | Regla |
|---|---|
| Core domain-agnostic | Los jobs describen cuándo y dónde llamar; no describen negocio interno |
| Manifest-first | Las definiciones nacen del manifest validado y versionado |
| Remote execution | El Core invoca endpoints remotos; no ejecuta plugins locales |
| Seguridad compartida | Headers, sanitización y manejo de errores deben alinearse con Gateway |
| Persistencia antes que automatización | No se programa nada sin definiciones y runs auditables |
| Tests obligatorios | Cada requisito crítico debe tener test unitario o integración según aplique |

---

## 6. Requisitos

### 6.1. Manifest

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-MAN-001 | El manifest debe aceptar un arreglo top-level opcional `jobs` | Alta |
| JOB-MAN-002 | Cada job debe declarar identificador estable, nombre visible, endpoint remoto, método permitido y política de schedule | Alta |
| JOB-MAN-003 | La validación AJV debe rechazar campos desconocidos o tipos inválidos manteniendo el modo estricto actual | Alta |
| JOB-MAN-004 | El contrato no debe contener nombres, campos ni reglas de dominios concretos | Alta |
| JOB-MAN-005 | La sincronización de registry debe persistir las definiciones derivadas del manifest de forma transaccional | Alta |

### 6.2. Scheduling y disparo

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-SCHED-001 | El sistema debe permitir disparo manual admin de un job instalado | Alta |
| JOB-SCHED-002 | El sistema debe preparar un loop futuro para detectar jobs vencidos por instalación activa | Media |
| JOB-SCHED-003 | El sistema debe impedir ejecuciones duplicadas para la misma definición, instalación y ventana planificada | Alta |
| JOB-SCHED-004 | El sistema debe soportar estados mínimos `pending`, `running`, `succeeded`, `failed`, `skipped` | Alta |

### 6.3. Runs y persistencia

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-RUN-001 | El sistema debe persistir definiciones en `app_job_definitions` | Alta |
| JOB-RUN-002 | El sistema debe persistir ejecuciones en `app_job_runs` | Alta |
| JOB-RUN-003 | Cada run debe registrar app, versión, instalación, usuario, timestamps, estado, request id y error sanitizado si aplica | Alta |
| JOB-RUN-004 | Las respuestas remotas no deben persistirse completas salvo metadatos seguros explícitos | Alta |

### 6.4. Seguridad

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-SEC-001 | El endpoint manual debe requerir rol admin | Alta |
| JOB-SEC-002 | Las llamadas remotas deben incluir headers de contexto equivalentes al Gateway | Alta |
| JOB-SEC-003 | Logs, errores y auditoría deben sanitizar secrets, tokens, cookies y URLs sensibles | Alta |
| JOB-SEC-004 | Un job solo puede ejecutarse para instalaciones activas y versiones disponibles/compatibles | Alta |

### 6.5. Observabilidad

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-OBS-001 | Cada ejecución debe emitir auditoría/evento para inicio y resultado final | Alta |
| JOB-OBS-002 | Cada llamada debe tener `requestId` correlacionable | Alta |
| JOB-OBS-003 | Los errores remotos deben mapearse a códigos internos sin exponer detalles sensibles | Alta |

### 6.6. CI y tests

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-CI-001 | Los tests de persistencia y ejecución deben ser integration tests gated por `RUN_DATABASE_INTEGRATION_TESTS=true` | Alta |
| JOB-CI-002 | La validación de manifest debe cubrir casos válidos, inválidos y campos desconocidos | Alta |
| JOB-CI-003 | Los tests deben verificar prevención de duplicados/concurrencia | Alta |

### 6.7. Regla Core

| ID | Requisito | Prioridad |
|---|---|---|
| JOB-CORE-001 | El Core no debe contener lógica de negocio específica de ninguna app | Bloqueante |

---

## 7. Criterios de aceptación

- El contrato `jobs` queda documentado y validado por AJV sin romper manifests existentes.
- Registry sync persiste definiciones de jobs junto con metadata de app/version dentro de una transacción.
- Existe persistencia de runs con estados, timestamps, correlación y errores sanitizados.
- Existe endpoint admin para ejecutar manualmente un job de una instalación activa.
- Las llamadas remotas reutilizan headers y sanitización alineadas al Gateway.
- La duplicación concurrente queda bloqueada por una clave única de ejecución.
- Los tests DB-gated cubren sincronización, manual run y prevención de duplicados.
- Ningún requisito introduce lógica específica de Finance, Flights u otra app concreta.

---

## 8. Decisiones abiertas

| ID | Decisión | Opciones |
|---|---|---|
| OPEN-JOB-001 | Formato final de schedule | `cron`, `interval`, `manual` o combinación acotada |
| OPEN-JOB-002 | Alcance inicial del scheduler loop | Solo manual en primer merge o loop básico en batch posterior |
| OPEN-JOB-003 | Política de retries | Sin retry automático inicial, retry limitado, o retry por manifest |
| OPEN-JOB-004 | Retención de runs | Permanente inicial, TTL configurable o limpieza por job |
| OPEN-JOB-005 | Timeout remoto por defecto | Reusar gateway, configurar por job, o valor fijo Core |
