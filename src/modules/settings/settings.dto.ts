import { ApiProperty } from "@nestjs/swagger";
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
