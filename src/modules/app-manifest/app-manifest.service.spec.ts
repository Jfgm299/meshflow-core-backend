import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { AppManifestService } from "./app-manifest.service";

describe("AppManifestService", () => {
  const service = new AppManifestService();
  const fixturesPath = resolve(process.cwd(), "test/fixtures/registry");

  it("loads a valid manifest with collection schemas", async () => {
    const manifestUrl = pathToFileURL(resolve(fixturesPath, "valid-expenses-manifest.json")).toString();

    const result = await service.loadFromUrl(manifestUrl);

    expect(result.manifest.id).toBe("expenses");
    expect(result.manifest.type).toBe("remote-service");
    expect(result.collectionSchemas).toHaveLength(1);
    expect(result.collectionSchemas[0]?.name).toBe("expenses");
  });

  it("rejects invalid manifests", () => {
    expect(() => service.validate({ schemaVersion: "1.0", id: "ex" })).toThrow();
  });

  it("rejects incompatible manifests", async () => {
    const manifestUrl = pathToFileURL(resolve(fixturesPath, "incompatible-manifest.json")).toString();

    await expect(service.loadFromUrl(manifestUrl)).rejects.toThrow();
  });
});
