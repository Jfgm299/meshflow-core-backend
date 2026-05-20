import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AuditModule } from "../audit/audit.module";
import { DatabaseModule } from "../../database/database.module";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RolesGuard } from "../auth/roles.guard";
import { RolesModule } from "../roles/roles.module";
import { AppJobsSchedulerService } from "./app-jobs-scheduler.service";
import { AppJobsController } from "./app-jobs.controller";
import { AppJobsRepository } from "./app-jobs.repository";
import { AppJobsService } from "./app-jobs.service";

@Module({
  imports: [DatabaseModule, JwtModule, RolesModule, AuditModule],
  controllers: [AppJobsController],
  providers: [AppJobsRepository, AppJobsService, AppJobsSchedulerService, JwtAuthGuard, RolesGuard],
  exports: [AppJobsService]
})
export class AppJobsModule {}
