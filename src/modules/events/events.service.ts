import { Injectable } from "@nestjs/common";
import { DatabaseService, type DatabaseTransaction } from "../../database/database.service";
import { eventLogs } from "../../database/schema";
import { sanitizeLogObject } from "../audit/audit-log-sanitizer";
import type { EventLogInput } from "./events.types";

type EventsDatabase = DatabaseTransaction | DatabaseService["db"];

@Injectable()
export class EventsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async record(input: EventLogInput, db: EventsDatabase = this.databaseService.db): Promise<void> {
    await db.insert(eventLogs).values({ ...input, payload: sanitizeLogObject(input.payload) });
  }
}
