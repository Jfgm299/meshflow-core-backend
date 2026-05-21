import {
  rejectUnknownFields,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const APP_LIFECYCLE_FIELDS = [] as const;

export class AppLifecycleRequestDto {
  static validate(input: unknown): ValidationResult<AppLifecycleRequestDto> {
    const objectResult = requireObject(input ?? {});
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = rejectUnknownFields(objectResult.value, APP_LIFECYCLE_FIELDS);

    if (errors.length > 0) {
      return { errors };
    }

    const dto = new AppLifecycleRequestDto();
    return { value: dto, errors: [] };
  }
}
