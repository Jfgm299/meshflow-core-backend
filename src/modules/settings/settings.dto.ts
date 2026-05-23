import { ApiProperty } from "@nestjs/swagger";
import { APP_TYPE, type AppType } from "../../database/schema/enums";
import {
  optionalString,
  rejectUnknownFields,
  requireNonEmptyString,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const UPDATE_SETTINGS_FIELDS = ["preferredLanguage"] as const;

export class UpdateSettingsRequestDto {
  @ApiProperty({ example: "en" })
  preferredLanguage!: string;

  static validate(input: unknown): ValidationResult<UpdateSettingsRequestDto> {
    const objectResult = requireObject(input);
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, UPDATE_SETTINGS_FIELDS),
      ...requireNonEmptyString(objectResult.value, "preferredLanguage"),
      ...optionalString(objectResult.value, "preferredLanguage")
    ];

    if (errors.length > 0) {
      return { errors };
    }

    return { value: { preferredLanguage: objectResult.value.preferredLanguage as string }, errors: [] };
  }
}

export class AppSettingsSchemaDto {
  @ApiProperty({ example: "internal://settings/settings.schema.json" })
  schemaUrl!: string;

  @ApiProperty({ example: "a8f5f167f44f4964e6c998dee827110c", nullable: true })
  schemaHash!: string | null;

  @ApiProperty({ type: "object", additionalProperties: true })
  schemaJson!: Record<string, unknown>;
}

export class ConfigurableAppSummaryDto {
  @ApiProperty({ example: "settings" })
  appId!: string;

  @ApiProperty({ example: "Settings" })
  name!: string;

  @ApiProperty({ enum: Object.values(APP_TYPE), example: APP_TYPE.SYSTEM_CORE })
  type!: AppType;

  @ApiProperty({ example: "1.3.0" })
  installedVersion!: string;

  @ApiProperty({ example: true })
  isCore!: boolean;

  @ApiProperty({ example: true })
  settingsAvailable!: true;

  @ApiProperty({ type: AppSettingsSchemaDto })
  settingsSchema!: AppSettingsSchemaDto;
}

export class ConfigurableAppMetadataDto {
  @ApiProperty({ example: "settings" })
  appId!: string;

  @ApiProperty({ example: "Settings" })
  name!: string;

  @ApiProperty({ enum: Object.values(APP_TYPE), example: APP_TYPE.SYSTEM_CORE })
  type!: AppType;

  @ApiProperty({ example: "1.3.0" })
  installedVersion!: string;

  @ApiProperty({ example: true })
  isCore!: boolean;
}

export class ConfigurableAppSettingsDetailDto {
  @ApiProperty({ type: ConfigurableAppMetadataDto })
  app!: ConfigurableAppMetadataDto;

  @ApiProperty({ type: AppSettingsSchemaDto })
  settingsSchema!: AppSettingsSchemaDto;

  @ApiProperty({ type: "object", additionalProperties: true, example: {} })
  settingsJson!: Record<string, unknown>;
}
