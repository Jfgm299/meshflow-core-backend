import { NotFoundException } from "@nestjs/common";
import { APP_TYPE } from "../../database/schema/enums";
import { SettingsService } from "./settings.service";
import type { DatabaseService } from "../../database/database.service";

class MockSelectQuery implements PromiseLike<unknown[]> {
  readonly from = jest.fn((_table: unknown): MockSelectQuery => this);
  readonly innerJoin = jest.fn((_table: unknown, _condition: unknown): MockSelectQuery => this);
  readonly where = jest.fn((_condition: unknown): MockSelectQuery => this);
  readonly limit = jest.fn((_count: number): MockSelectQuery => this);

  constructor(private readonly rows: unknown[]) {}

  then<TResult1 = unknown[], TResult2 = never>(
    onfulfilled?: ((value: unknown[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.rows).then(onfulfilled, onrejected);
  }
}

interface MockDatabaseContext {
  databaseService: DatabaseService;
  queries: MockSelectQuery[];
}

describe("SettingsService", () => {
  it("lists only configurable apps returned by the active installed apps query", async () => {
    const schemaJson = { type: "object", additionalProperties: false, properties: {} };
    const { databaseService, queries } = createDatabaseService([
      [
        {
          appId: "settings",
          name: "Settings",
          type: APP_TYPE.SYSTEM_CORE,
          isCore: true,
          installedVersion: "1.3.0",
          schemaUrl: "internal://settings/settings.schema.json",
          schemaHash: "settings-hash",
          schemaJson
        },
        {
          appId: "expenses",
          name: "Expenses",
          type: APP_TYPE.REMOTE_SERVICE,
          isCore: false,
          installedVersion: "2.0.0",
          schemaUrl: "https://registry.test/expenses/settings.schema.json",
          schemaHash: "expenses-hash",
          schemaJson
        }
      ]
    ]);
    const service = new SettingsService(databaseService);

    await expect(service.listConfigurableApps("user-1")).resolves.toEqual([
      {
        appId: "expenses",
        name: "Expenses",
        type: APP_TYPE.REMOTE_SERVICE,
        installedVersion: "2.0.0",
        isCore: false,
        settingsAvailable: true,
        settingsSchema: {
          schemaUrl: "https://registry.test/expenses/settings.schema.json",
          schemaHash: "expenses-hash",
          schemaJson
        }
      },
      {
        appId: "settings",
        name: "Settings",
        type: APP_TYPE.SYSTEM_CORE,
        installedVersion: "1.3.0",
        isCore: true,
        settingsAvailable: true,
        settingsSchema: {
          schemaUrl: "internal://settings/settings.schema.json",
          schemaHash: "settings-hash",
          schemaJson
        }
      }
    ]);
    expect(queries[0]?.innerJoin).toHaveBeenCalledTimes(3);
    expect(queries[0]?.where).toHaveBeenCalledTimes(1);
  });

  it("excludes apps without persisted settings schemas by requiring the schema join", async () => {
    const { databaseService, queries } = createDatabaseService([[]]);
    const service = new SettingsService(databaseService);

    await expect(service.listConfigurableApps("user-1")).resolves.toEqual([]);
    expect(queries[0]?.innerJoin).toHaveBeenCalledTimes(3);
  });

  it("returns app settings detail with persisted schema and defaults missing values to an empty object", async () => {
    const schemaJson = { type: "object", additionalProperties: false, properties: {} };
    const { databaseService } = createDatabaseService([
      [
        {
          appId: "expenses",
          name: "Expenses",
          type: APP_TYPE.REMOTE_SERVICE,
          isCore: false,
          installedVersion: "2.0.0",
          schemaUrl: "https://registry.test/expenses/settings.schema.json",
          schemaHash: "expenses-hash",
          schemaJson
        }
      ],
      []
    ]);
    const service = new SettingsService(databaseService);

    await expect(service.getConfigurableAppSettings("user-1", "expenses")).resolves.toEqual({
      app: {
        appId: "expenses",
        name: "Expenses",
        type: APP_TYPE.REMOTE_SERVICE,
        installedVersion: "2.0.0",
        isCore: false
      },
      settingsSchema: {
        schemaUrl: "https://registry.test/expenses/settings.schema.json",
        schemaHash: "expenses-hash",
        schemaJson
      },
      settingsJson: {}
    });
  });

  it("returns persisted user values for the app detail endpoint", async () => {
    const { databaseService } = createDatabaseService([
      [
        {
          appId: "settings",
          name: "Settings",
          type: APP_TYPE.SYSTEM_CORE,
          isCore: true,
          installedVersion: "1.3.0",
          schemaUrl: "internal://settings/settings.schema.json",
          schemaHash: "settings-hash",
          schemaJson: { type: "object" }
        }
      ],
      [{ settingsJson: { preferredView: "compact" } }]
    ]);
    const service = new SettingsService(databaseService);

    const detail = await service.getConfigurableAppSettings("user-1", "settings");

    expect(detail.settingsJson).toEqual({ preferredView: "compact" });
  });

  it("returns not found when the app is not installed or has no persisted schema", async () => {
    const { databaseService } = createDatabaseService([[]]);
    const service = new SettingsService(databaseService);

    await expect(service.getConfigurableAppSettings("user-1", "missing-app")).rejects.toThrow(NotFoundException);
  });
});

function createDatabaseService(selectRows: unknown[][]): MockDatabaseContext {
  const queries: MockSelectQuery[] = [];
  let selectIndex = 0;
  const select = jest.fn((_selection: unknown): MockSelectQuery => {
    const query = new MockSelectQuery(selectRows[selectIndex] ?? []);
    selectIndex += 1;
    queries.push(query);
    return query;
  });

  return {
    databaseService: { db: { select } } as unknown as DatabaseService,
    queries
  };
}
