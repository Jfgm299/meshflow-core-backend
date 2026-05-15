import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  optionalString,
  rejectUnknownFields,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const APP_LIFECYCLE_FIELDS = ["version"] as const;

export class AppLifecycleVersionDto {
  @ApiPropertyOptional({ example: "1.0.0" })
  version?: string;

  static validate(input: unknown): ValidationResult<AppLifecycleVersionDto> {
    const objectResult = requireObject(input ?? {});
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, APP_LIFECYCLE_FIELDS),
      ...optionalString(objectResult.value, "version")
    ];

    if (errors.length > 0) {
      return { errors };
    }

    const dto = new AppLifecycleVersionDto();
    if (typeof objectResult.value.version === "string") {
      dto.version = objectResult.value.version;
    }
    return { value: dto, errors: [] };
  }
}
