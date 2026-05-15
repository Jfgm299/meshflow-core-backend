import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException
} from "@nestjs/common";
import Ajv, { type AnySchema, type ErrorObject, type ValidateFunction } from "ajv";
import { and, eq, isNull } from "drizzle-orm";
import { DatabaseService, type DatabaseTransaction } from "../../database/database.service";
import {
  appCollections,
  appDefinitions,
  appInstallations,
  appPermissions,
  appRecords
} from "../../database/schema";
import { ACTOR_TYPE, APP_INSTALLATION_STATUS } from "../../database/schema/enums";
import { AppPermissionsService } from "../app-permissions/app-permissions.service";
import { buildStorageAuditMetadata } from "../audit/audit-log-builders";
import { AuditService } from "../audit/audit.service";
import { AUDIT_ACTION, AUDIT_TARGET_TYPE } from "../audit/audit.types";
import { buildStorageEventPayload } from "../events/event-log-builders";
import { EventsService } from "../events/events.service";
import { EVENT_TYPE, type EventType } from "../events/events.types";
import type { AppStoragePagination, AppStorageRecordView, AppStorageRequestContext } from "./app-storage.types";

const STORAGE_PERMISSION = {
  READ: "storage:read",
  WRITE: "storage:write"
} as const;

interface ActiveCollectionContext {
  appVersionId: string;
  schemaJson: unknown;
}

interface AppRecordRow {
  id: string;
  userId: string;
  collectionName: string;
  data: unknown;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

@Injectable()
export class AppStorageService {
  private readonly ajv = new Ajv({ allErrors: true, strict: true });

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly appPermissionsService: AppPermissionsService,
    private readonly auditService: AuditService,
    private readonly eventsService: EventsService
  ) {}

  async createRecord(context: AppStorageRequestContext, data: unknown): Promise<AppStorageRecordView> {
    const collectionContext = await this.resolveActiveCollectionContext(context, STORAGE_PERMISSION.WRITE);
    this.assertValidData(collectionContext.schemaJson, data);

    const created = await this.databaseService.transaction(async (tx) => {
      const [record] = await tx
        .insert(appRecords)
        .values({
          appDefinitionId: context.serviceApp.appDefinitionId,
          appVersionId: collectionContext.appVersionId,
          userId: context.userId,
          collectionName: context.collection,
          data
        })
        .returning();

      if (!record) {
        throw new Error("Failed to create storage record");
      }

      await this.recordStorageWriteSideEffects(tx, context, record.id, AUDIT_ACTION.STORAGE_RECORD_CREATE, EVENT_TYPE.STORAGE_RECORD_CREATED);
      return record;
    });

    return this.toRecordView(context.appId, created);
  }

  async listRecords(
    context: AppStorageRequestContext,
    pagination: AppStoragePagination
  ): Promise<AppStorageRecordView[]> {
    await this.resolveActiveCollectionContext(context, STORAGE_PERMISSION.READ);
    const records = await this.databaseService.db
      .select()
      .from(appRecords)
      .where(this.recordScope(context))
      .limit(pagination.limit)
      .offset(pagination.offset);

    return records.map((record) => this.toRecordView(context.appId, record));
  }

  async getRecord(context: AppStorageRequestContext, recordId: string): Promise<AppStorageRecordView> {
    await this.resolveActiveCollectionContext(context, STORAGE_PERMISSION.READ);
    const record = await this.getActiveRecord(context, recordId);
    return this.toRecordView(context.appId, record);
  }

  async updateRecord(context: AppStorageRequestContext, recordId: string, data: unknown): Promise<AppStorageRecordView> {
    const collectionContext = await this.resolveActiveCollectionContext(context, STORAGE_PERMISSION.WRITE);
    this.assertValidData(collectionContext.schemaJson, data);

    const updated = await this.databaseService.transaction(async (tx) => {
      const [record] = await tx
        .update(appRecords)
        .set({ data, appVersionId: collectionContext.appVersionId, updatedAt: new Date() })
        .where(and(eq(appRecords.id, recordId), this.recordScope(context)))
        .returning();

      if (!record) {
        throw new NotFoundException("Storage record not found");
      }

      await this.recordStorageWriteSideEffects(tx, context, record.id, AUDIT_ACTION.STORAGE_RECORD_UPDATE, EVENT_TYPE.STORAGE_RECORD_UPDATED);
      return record;
    });

    return this.toRecordView(context.appId, updated);
  }

  async deleteRecord(context: AppStorageRequestContext, recordId: string): Promise<AppStorageRecordView> {
    await this.resolveActiveCollectionContext(context, STORAGE_PERMISSION.WRITE);

    const deleted = await this.databaseService.transaction(async (tx) => {
      const now = new Date();
      const [record] = await tx
        .update(appRecords)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(appRecords.id, recordId), this.recordScope(context)))
        .returning();

      if (!record) {
        throw new NotFoundException("Storage record not found");
      }

      await this.recordStorageWriteSideEffects(tx, context, record.id, AUDIT_ACTION.STORAGE_RECORD_DELETE, EVENT_TYPE.STORAGE_RECORD_DELETED);
      return record;
    });

    return this.toRecordView(context.appId, deleted);
  }

  private async resolveActiveCollectionContext(
    context: AppStorageRequestContext,
    requiredPermission: string
  ): Promise<ActiveCollectionContext> {
    this.assertRouteAppMatchesServiceApp(context);
    await this.appPermissionsService.assertActiveInstallationForUser(context.serviceApp.appDefinitionId, context.userId);
    await this.appPermissionsService.assertScopesDeclaredByActiveInstallation(
      context.serviceApp.appDefinitionId,
      context.userId,
      [requiredPermission]
    );

    const [row] = await this.databaseService.db
      .select({ appVersionId: appInstallations.appVersionId, schemaJson: appCollections.schemaJson })
      .from(appInstallations)
      .innerJoin(appDefinitions, eq(appInstallations.appDefinitionId, appDefinitions.id))
      .innerJoin(appCollections, eq(appInstallations.appVersionId, appCollections.appVersionId))
      .innerJoin(appPermissions, eq(appInstallations.appVersionId, appPermissions.appVersionId))
      .where(
        and(
          eq(appDefinitions.appId, context.appId),
          eq(appInstallations.appDefinitionId, context.serviceApp.appDefinitionId),
          eq(appInstallations.userId, context.userId),
          eq(appInstallations.status, APP_INSTALLATION_STATUS.INSTALLED),
          eq(appCollections.name, context.collection),
          eq(appPermissions.permission, requiredPermission)
        )
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException("Storage collection not found");
    }

    return row;
  }

  private async getActiveRecord(context: AppStorageRequestContext, recordId: string): Promise<AppRecordRow> {
    const [record] = await this.databaseService.db
      .select()
      .from(appRecords)
      .where(and(eq(appRecords.id, recordId), this.recordScope(context)))
      .limit(1);

    if (!record) {
      throw new NotFoundException("Storage record not found");
    }

    return record;
  }

  private recordScope(context: AppStorageRequestContext) {
    return and(
      eq(appRecords.appDefinitionId, context.serviceApp.appDefinitionId),
      eq(appRecords.userId, context.userId),
      eq(appRecords.collectionName, context.collection),
      isNull(appRecords.deletedAt)
    );
  }

  private assertRouteAppMatchesServiceApp(context: AppStorageRequestContext): void {
    if (context.appId !== context.serviceApp.appId) {
      throw new ForbiddenException("Service token cannot access another app context");
    }
  }

  private assertValidData(schemaJson: unknown, data: unknown): void {
    const validate = this.compileSchema(schemaJson);
    const valid = validate(data);

    if (!valid) {
      throw new BadRequestException(`Storage record data does not match collection schema: ${this.formatAjvErrors(validate.errors)}`);
    }
  }

  private compileSchema(schemaJson: unknown): ValidateFunction<unknown> {
    try {
      return this.ajv.compile<unknown>(schemaJson as AnySchema);
    } catch {
      throw new InternalServerErrorException("Stored collection schema is invalid");
    }
  }

  private formatAjvErrors(errors: ErrorObject[] | null | undefined): string {
    if (!errors || errors.length === 0) {
      return "unknown validation error";
    }

    return errors.map((error) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`).join("; ");
  }

  private async recordStorageWriteSideEffects(
    tx: DatabaseTransaction,
    context: AppStorageRequestContext,
    recordId: string,
    auditAction: typeof AUDIT_ACTION[keyof typeof AUDIT_ACTION],
    eventType: EventType
  ): Promise<void> {
    await this.auditService.record(
      {
        actorType: ACTOR_TYPE.APP,
        actorId: context.serviceApp.serviceTokenId,
        action: auditAction,
        targetType: AUDIT_TARGET_TYPE.APP_RECORD,
        targetId: recordId,
        metadata: buildStorageAuditMetadata({ appId: context.appId, userId: context.userId, collection: context.collection })
      },
      tx
    );

    await this.eventsService.record(
      {
        eventType,
        appDefinitionId: context.serviceApp.appDefinitionId,
        userId: context.userId,
        payload: buildStorageEventPayload({ recordId, collection: context.collection })
      },
      tx
    );
  }

  private toRecordView(appId: string, record: AppRecordRow): AppStorageRecordView {
    return {
      id: record.id,
      appId,
      userId: record.userId,
      collection: record.collectionName,
      data: record.data,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt
    };
  }
}
