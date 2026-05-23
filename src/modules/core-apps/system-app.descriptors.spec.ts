import { APP_TYPE } from "../../database/schema/enums";
import { CORE_APP_ID, CORE_APP_VERSION } from "./core-app.constants";
import {
  getSystemAppSettingsSchema,
  SYSTEM_APP_DESCRIPTORS,
  SYSTEM_APP_RUNTIME_KIND
} from "./system-app.descriptors";

describe("SYSTEM_APP_DESCRIPTORS", () => {
  it("declares every built-in core app as a formal system app descriptor", () => {
    const appIds = SYSTEM_APP_DESCRIPTORS.map((descriptor) => descriptor.appId);

    expect(appIds).toEqual([CORE_APP_ID.APP_STORE, CORE_APP_ID.SETTINGS]);
  });

  it("uses the shared system app version consistently", () => {
    for (const descriptor of SYSTEM_APP_DESCRIPTORS) {
      expect(descriptor.version).toBe(CORE_APP_VERSION);
      expect(descriptor.manifest.version).toBe(CORE_APP_VERSION);
    }
  });

  it("uses the system-core app type while marking runtime as a Core module", () => {
    for (const descriptor of SYSTEM_APP_DESCRIPTORS) {
      expect(descriptor.type).toBe(APP_TYPE.SYSTEM_CORE);
      expect(descriptor.manifest.type).toBe(APP_TYPE.SYSTEM_CORE);
      expect(descriptor.manifest.core).toBe(true);
      expect(descriptor.manifest.runtime.kind).toBe(SYSTEM_APP_RUNTIME_KIND.CORE_MODULE);
      expect(descriptor.manifestUrl).toBe(`internal://${descriptor.appId}/manifest.json`);
      expect(descriptor.manifest.service.baseUrl).toBe(`internal://${descriptor.appId}`);
    }
  });

  it("provides a resolvable settings schema for each system-core descriptor", () => {
    for (const descriptor of SYSTEM_APP_DESCRIPTORS) {
      expect(descriptor.manifest.settings.schema).toBe(`internal://${descriptor.appId}/settings.schema.json`);
      expect(getSystemAppSettingsSchema(descriptor.appId)).toEqual({
        type: "object",
        additionalProperties: false,
        properties: {}
      });
    }
  });
});
