import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { setupApplication } from "../src/app.setup";
import { DatabaseService } from "../src/database/database.service";
import { AdminSeedService } from "../src/modules/auth/admin-seed.service";

interface OpenApiDocument {
  openapi: string;
  paths: Record<string, Record<string, OpenApiOperation>>;
  tags?: Array<{ name: string }>;
  components?: {
    securitySchemes?: Record<string, unknown>;
  };
}

interface OpenApiOperation {
  summary?: string;
  description?: string;
  tags?: string[];
}

interface MeshFlowErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

describe("OpenAPI, errors, validation, and logging (integration)", () => {
  let app: INestApplication;
  let logSpy: jest.SpyInstance<void, Parameters<typeof console.log>>;
  let warnSpy: jest.SpyInstance<void, Parameters<typeof console.warn>>;
  let errorSpy: jest.SpyInstance<void, Parameters<typeof console.error>>;

  beforeEach(async () => {
    logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ ping: async () => ({ status: "up" }) })
      .overrideProvider(AdminSeedService)
      .useValue({ onModuleInit: async () => undefined })
      .compile();

    app = moduleRef.createNestApplication();
    setupApplication(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("exposes /docs-json with key paths, tags, and bearer security", async () => {
    await request(app.getHttpServer())
      .get("/docs-json")
      .expect(200)
      .expect((response) => {
        const body = response.body as OpenApiDocument;
        expect(body.openapi).toMatch(/^3\./);
        expect(Object.keys(body.paths)).toEqual(
          expect.arrayContaining([
            "/auth/login",
            "/auth/register",
            "/auth/me",
            "/users",
            "/settings/me",
            "/my/apps",
            "/my/apps/{appId}/reinstall",
            "/app-store/apps"
          ])
        );
        expect(body.tags?.map((tag) => tag.name)).toEqual(
          expect.arrayContaining(["auth", "users", "settings", "app-store", "my-apps", "app-gateway"])
        );
        expect(body.components?.securitySchemes?.bearer).toBeDefined();

        const appGatewayOperation = Object.values(body.paths)
          .flatMap((pathItem) => Object.values(pathItem))
          .find((operation) => operation.tags?.includes("app-gateway"));
        expect(appGatewayOperation?.description).toContain("active installation");
        expect(appGatewayOperation?.description).toContain("strips client-supplied secrets");
      });
  });

  it("returns consistent error format for unauthenticated, not found, and validation errors", async () => {
    await expectMeshFlowError(request(app.getHttpServer()).get("/auth/me"), 401, "UNAUTHENTICATED");
    await expectMeshFlowError(request(app.getHttpServer()).get("/does-not-exist"), 404, "NOT_FOUND");
    await expectMeshFlowError(
      request(app.getHttpServer()).post("/auth/login").send({ email: "admin@meshflow.local", extra: "nope" }),
      400,
      "VALIDATION_FAILED"
    );
  });

  it("logs request completion and exceptions without leaking secrets", async () => {
    const bearer = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature";
    await request(app.getHttpServer())
      .get("/auth/me")
      .set("Authorization", `Bearer ${bearer}`)
      .set("Cookie", "meshflow_refresh=secret-cookie")
      .expect(401);

    const completionLog = parseLog(logSpy.mock.calls.at(-1)?.[0]);
    expect(completionLog).toMatchObject({
      level: "info",
      event: "http.request.completed",
      method: "GET",
      path: "/auth/me",
      statusCode: 401,
      requestId: expect.any(String)
    });
    expect(typeof completionLog.durationMs).toBe("number");

    const exceptionLog = parseLog(errorSpy.mock.calls.at(-1)?.[0]);
    expect(exceptionLog).toMatchObject({
      level: "error",
      event: "http.request.failed",
      errorCode: "UNAUTHENTICATED",
      requestId: expect.any(String)
    });

    const allLogs = JSON.stringify([...logSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls]);
    expect(allLogs).not.toContain(bearer);
    expect(allLogs).not.toContain("secret-cookie");
    expect(allLogs).not.toContain("postgres://meshflow:meshflow");
    expect(allLogs).not.toContain("stack trace");
  });
});

async function expectMeshFlowError(
  requestPromise: request.Test,
  statusCode: number,
  code: string
): Promise<void> {
  await requestPromise.expect(statusCode).expect((response) => {
    const body = response.body as MeshFlowErrorBody;
    expect(body.error).toMatchObject({ code, requestId: expect.any(String) });
    expect(JSON.stringify(body)).not.toContain("stack");
    expect(JSON.stringify(body)).not.toContain("postgres://");
  });
}

function parseLog(input: string | undefined): Record<string, unknown> {
  if (!input) {
    throw new Error("Expected structured log line");
  }
  return JSON.parse(input) as Record<string, unknown>;
}
