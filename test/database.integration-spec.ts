import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../src/database/database.service";

const RUN_DATABASE_INTEGRATION_TESTS = process.env.RUN_DATABASE_INTEGRATION_TESTS === "true";

const describeDatabase = RUN_DATABASE_INTEGRATION_TESTS ? describe : describe.skip;

describeDatabase("DatabaseService (integration)", () => {
  let service: DatabaseService;

  beforeAll(async () => {
    const configService = new ConfigService({
      DATABASE_URL: process.env.DATABASE_URL
    });

    service = new DatabaseService(configService);
    await service.onModuleInit();
  });

  afterAll(async () => {
    await service.onModuleDestroy();
  });

  it("connects to PostgreSQL", async () => {
    await expect(service.ping()).resolves.toEqual({ status: "up" });
  });
});
