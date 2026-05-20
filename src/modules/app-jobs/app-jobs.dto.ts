import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  optionalString,
  rejectUnknownFields,
  requireNonEmptyString,
  requireObject,
  type ValidationErrorDetail,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const MANUAL_JOB_RUN_FIELDS = ["installationId", "runKey"] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RUN_KEY_MAX_LENGTH = 160;

export class ManualAppJobRunRequestDto {
  @ApiProperty({ format: "uuid", description: "Active app installation that owns the job execution context." })
  installationId!: string;

  @ApiPropertyOptional({
    maxLength: RUN_KEY_MAX_LENGTH,
    description:
      "Optional idempotency key for this manual execution. Reusing the same key for the same job and installation will not execute the remote app twice."
  })
  runKey?: string;

  static validate(input: unknown): ValidationResult<ManualAppJobRunRequestDto> {
    const objectResult = requireObject(input);
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, MANUAL_JOB_RUN_FIELDS),
      ...requireNonEmptyString(objectResult.value, "installationId"),
      ...optionalString(objectResult.value, "runKey"),
      ...validateInstallationId(objectResult.value),
      ...validateRunKey(objectResult.value)
    ];

    if (errors.length > 0) {
      return { errors };
    }

    const dto = new ManualAppJobRunRequestDto();
    dto.installationId = objectResult.value.installationId as string;
    if (typeof objectResult.value.runKey === "string" && objectResult.value.runKey.trim().length > 0) {
      dto.runKey = objectResult.value.runKey.trim();
    }
    return { value: dto, errors: [] };
  }
}

function validateInstallationId(input: Record<string, unknown>): ValidationErrorDetail[] {
  const value = input.installationId;
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    return [{ field: "installationId", message: "installationId must be a uuid" }];
  }
  return [];
}

function validateRunKey(input: Record<string, unknown>): ValidationErrorDetail[] {
  const value = input.runKey;
  if (value === undefined) {
    return [];
  }

  if (typeof value !== "string" || value.trim().length === 0) {
    return [{ field: "runKey", message: "runKey must be a non-empty string when provided" }];
  }

  if (value.length > RUN_KEY_MAX_LENGTH) {
    return [{ field: "runKey", message: `runKey must be at most ${RUN_KEY_MAX_LENGTH} characters` }];
  }

  return [];
}
