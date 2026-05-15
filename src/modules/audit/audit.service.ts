import { Injectable } from "@nestjs/common";
import { DatabaseService, type DatabaseTransaction } from "../../database/database.service";
import { auditLogs } from "../../database/schema";
import { sanitizeLogObject } from "./audit-log-sanitizer";
import type { AuditLogInput } from "./audit.types";

type AuditDatabase = DatabaseTransaction | DatabaseService["db"];

@Injectable()
export class AuditService {
  constructor(private readonly databaseService: DatabaseService) {}

  async record(input: AuditLogInput, db: AuditDatabase = this.databaseService.db): Promise<void> {
    await db.insert(auditLogs).values({ ...input, metadata: sanitizeLogObject(input.metadata) });
  }
}
