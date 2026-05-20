import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AppJobsService } from "./app-jobs.service";

const DEFAULT_SCHEDULER_INTERVAL_MS = 60_000;
const MIN_SCHEDULER_INTERVAL_MS = 1_000;

@Injectable()
export class AppJobsSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppJobsSchedulerService.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly appJobsService: AppJobsService,
    private readonly configService: ConfigService
  ) {}

  onModuleInit(): void {
    if (!this.configService.get<boolean>("appJobsSchedulerEnabled")) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, this.resolveIntervalMs());
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      const result = await this.appJobsService.runDueJobs(new Date());
      if (result.executed > 0 || result.failed > 0) {
        this.logger.log(
          `Processed due app jobs: considered=${result.considered} executed=${result.executed} failed=${result.failed} skipped=${result.skipped}`
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown app jobs scheduler error";
      this.logger.error(message);
    } finally {
      this.running = false;
    }
  }

  private resolveIntervalMs(): number {
    const configuredInterval = this.configService.get<number>("appJobsSchedulerIntervalMs") ?? DEFAULT_SCHEDULER_INTERVAL_MS;
    return Math.max(configuredInterval, MIN_SCHEDULER_INTERVAL_MS);
  }
}
