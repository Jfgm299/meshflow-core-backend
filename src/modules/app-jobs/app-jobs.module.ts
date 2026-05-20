import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AppJobsRepository } from "./app-jobs.repository";
import { AppJobsService } from "./app-jobs.service";

@Module({
  imports: [DatabaseModule],
  providers: [AppJobsRepository, AppJobsService],
  exports: [AppJobsService]
})
export class AppJobsModule {}
