import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { BadRequestException, Injectable } from "@nestjs/common";
import Ajv2020 from "ajv/dist/2020";
import * as semver from "semver";
import { APP_MANIFEST_SCHEMA } from "./app-manifest.schema";
import type { AppManifest, ResolvedAppManifest } from "./app-manifest.types";

const CURRENT_CORE_VERSION = "1.0.0";

@Injectable()
export class AppManifestService {
  private readonly ajv = new Ajv2020({ allErrors: true });
  private readonly validateManifest = this.ajv.compile<AppManifest>(APP_MANIFEST_SCHEMA);

  validate(input: unknown): AppManifest {
    if (!this.validateManifest(input)) {
      throw new BadRequestException({
        code: "APP_MANIFEST_INVALID",
        errors: this.validateManifest.errors ?? []
      });
    }

    const manifest = input;

    if (!semver.valid(manifest.version)) {
      throw new BadRequestException("App manifest version must be valid semver");
    }

    if (!semver.validRange(manifest.compatibility.core)) {
      throw new BadRequestException("App manifest core compatibility must be a valid semver range");
    }

    if (!semver.satisfies(CURRENT_CORE_VERSION, manifest.compatibility.core)) {
      throw new BadRequestException("App manifest is incompatible with this core version");
    }

    this.validateServiceBaseUrl(manifest.service.baseUrl);

    return manifest;
  }

  async loadFromUrl(manifestUrl: string): Promise<ResolvedAppManifest> {
    const manifestJson = await this.readJson(manifestUrl);
    const manifest = this.validate(manifestJson);
    const settingsSchemaUrl = this.resolveRelativeUrl(manifestUrl, manifest.settings.schema);
    const settingsSchema = await this.readJson(settingsSchemaUrl);
    this.validateSettingsSchema(settingsSchema, settingsSchemaUrl);
    const collectionSchemas = await Promise.all(
      manifest.collections.map(async (collection) => ({
        name: collection.name,
        schema: await this.readJson(this.resolveRelativeUrl(manifestUrl, collection.schema))
      }))
    );

    return {
      manifest,
      settingsSchema: {
        schemaUrl: settingsSchemaUrl,
        schema: settingsSchema
      },
      collectionSchemas
    };
  }

  validateSettingsSchema(schema: Record<string, unknown>, schemaUrl: string): void {
    try {
      this.ajv.compile(schema);
    } catch (error) {
      throw new BadRequestException({
        code: "APP_SETTINGS_SCHEMA_INVALID",
        schemaUrl,
        message: error instanceof Error ? error.message : "Invalid settings schema"
      });
    }
  }

  private validateServiceBaseUrl(baseUrl: string): void {
    const url = new URL(baseUrl);
    const isLocalhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";

    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost)) {
      throw new BadRequestException("App service baseUrl must use https or localhost http");
    }
  }

  private async readJson(url: string): Promise<Record<string, unknown>> {
    const content = await this.readText(url);
    const parsed = JSON.parse(content) as unknown;

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new BadRequestException(`Expected JSON object at ${url}`);
    }

    return parsed as Record<string, unknown>;
  }

  private async readText(url: string): Promise<string> {
    if (url.startsWith("file://")) {
      return readFile(new URL(url), "utf8");
    }

    if (url.startsWith("http://") || url.startsWith("https://")) {
      const response = await fetch(url);

      if (!response.ok) {
        throw new BadRequestException(`Failed to read ${url}: ${response.status}`);
      }

      return response.text();
    }

    return readFile(url, "utf8");
  }

  private resolveRelativeUrl(baseUrl: string, relativePath: string): string {
    if (relativePath.startsWith("http://") || relativePath.startsWith("https://")) {
      return relativePath;
    }

    if (baseUrl.startsWith("file://")) {
      return new URL(relativePath, baseUrl).toString();
    }

    if (baseUrl.startsWith("http://") || baseUrl.startsWith("https://")) {
      return new URL(relativePath, baseUrl).toString();
    }

    return resolve(dirname(baseUrl), relativePath);
  }
}
