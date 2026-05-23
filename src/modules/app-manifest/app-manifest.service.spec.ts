import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { AppManifestService } from "./app-manifest.service";

describe("AppManifestService", () => {
  const service = new AppManifestService();
  const fixturesPath = resolve(process.cwd(), "test/fixtures/registry");

  const createValidManifest = (): Record<string, unknown> => ({
    schemaVersion: "1.0",
    id: "expenses",
    name: "Expenses",
    version: "1.0.0",
    type: "remote-service",
    publisher: "meshflow",
    compatibility: {
      core: ">=1.0.0"
    },
    service: {
      baseUrl: "http://localhost:4010",
      healthPath: "/health",
      openapiPath: "/openapi.json"
    },
    permissions: ["storage:read", "storage:write"],
    settings: {
      schema: "./expenses-settings.schema.json"
    },
    collections: [
      {
        name: "expenses",
        schema: "./expenses.schema.json"
      }
    ],
    automations: {
      manifest: "./expenses-automations.json"
    }
  });

  const createValidJob = (): Record<string, unknown> => ({
    id: "process-due",
    name: "Process due items",
    path: "/internal/jobs/process-due",
    method: "POST",
    schedule: {
      type: "daily",
      time: "00:00",
      timezone: "UTC"
    },
    enabled: true,
    timeoutMs: 5000
  });

  it("loads a valid manifest with collection schemas", async () => {
    const manifestUrl = pathToFileURL(resolve(fixturesPath, "valid-expenses-manifest.json")).toString();

    const result = await service.loadFromUrl(manifestUrl);

    expect(result.manifest.id).toBe("expenses");
    expect(result.manifest.type).toBe("remote-service");
    expect(result.settingsSchema.schemaUrl).toBe(
      pathToFileURL(resolve(fixturesPath, "expenses-settings.schema.json")).toString()
    );
    expect(result.settingsSchema.schema).toEqual(
      expect.objectContaining({ type: "object", additionalProperties: false })
    );
    expect(result.collectionSchemas).toHaveLength(1);
    expect(result.collectionSchemas[0]?.name).toBe("expenses");
  });

  it("rejects invalid settings schemas while loading manifests", async () => {
    const manifestUrl = pathToFileURL(resolve(fixturesPath, "invalid-settings-schema-manifest.json")).toString();

    await expect(service.loadFromUrl(manifestUrl)).rejects.toThrow();
  });

  it("rejects invalid manifests", () => {
    expect(() => service.validate({ schemaVersion: "1.0", id: "ex" })).toThrow();
  });

  it("rejects incompatible manifests", async () => {
    const manifestUrl = pathToFileURL(resolve(fixturesPath, "incompatible-manifest.json")).toString();

    await expect(service.loadFromUrl(manifestUrl)).rejects.toThrow();
  });

  it("validates a manifest without jobs for backwards compatibility", () => {
    const result = service.validate(createValidManifest());

    expect(result.jobs).toBeUndefined();
  });

  it("validates a manifest with one daily POST job", () => {
    const manifest = createValidManifest();
    manifest.jobs = [createValidJob()];

    const result = service.validate(manifest);

    expect(result.jobs).toHaveLength(1);
    expect(result.jobs?.[0]?.id).toBe("process-due");
  });

  it("rejects job methods other than POST", () => {
    const manifest = createValidManifest();
    const job = createValidJob();
    job.method = "GET";
    manifest.jobs = [job];

    expect(() => service.validate(manifest)).toThrow();
  });

  it("rejects job paths without a leading slash", () => {
    const manifest = createValidManifest();
    const job = createValidJob();
    job.path = "internal/jobs/process-due";
    manifest.jobs = [job];

    expect(() => service.validate(manifest)).toThrow();
  });

  it("rejects invalid daily job times", () => {
    const manifest = createValidManifest();
    const job = createValidJob();
    job.schedule = {
      type: "daily",
      time: "24:00",
      timezone: "UTC"
    };
    manifest.jobs = [job];

    expect(() => service.validate(manifest)).toThrow();
  });

  it("rejects unknown fields in job declarations", () => {
    const manifest = createValidManifest();
    const job = createValidJob();
    job.unexpected = true;
    manifest.jobs = [job];

    expect(() => service.validate(manifest)).toThrow();
  });

  it("rejects domain-specific fields in generic job declarations", () => {
    const manifest = createValidManifest();
    const job = createValidJob();
    job.financeTransactionType = "invoice";
    manifest.jobs = [job];

    expect(() => service.validate(manifest)).toThrow();
  });
});
