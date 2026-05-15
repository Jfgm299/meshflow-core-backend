import { BadRequestException, Injectable, type ArgumentMetadata, type PipeTransform } from "@nestjs/common";

export interface ValidationErrorDetail {
  field: string;
  message: string;
}

export interface ValidationResult<TValue> {
  value?: TValue;
  errors: ValidationErrorDetail[];
}

export interface ValidatedDtoConstructor<TValue> {
  validate(input: unknown): ValidationResult<TValue>;
}

@Injectable()
export class ValidatedDtoPipe implements PipeTransform<unknown, unknown> {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const validator = this.resolveValidator(metadata.metatype);
    if (!validator) {
      return value;
    }

    const result = validator.validate(value);
    if (result.errors.length > 0) {
      throw new BadRequestException({
        message: "Validation failed",
        details: result.errors
      });
    }

    return result.value;
  }

  private resolveValidator(metatype: ArgumentMetadata["metatype"]): ValidatedDtoConstructor<unknown> | undefined {
    if (typeof metatype !== "function" || !("validate" in metatype)) {
      return undefined;
    }

    const candidate = metatype as unknown as Partial<ValidatedDtoConstructor<unknown>>;
    return typeof candidate.validate === "function" ? (candidate as ValidatedDtoConstructor<unknown>) : undefined;
  }
}

export function requireObject(input: unknown): { value?: Record<string, unknown>; errors: ValidationErrorDetail[] } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { errors: [{ field: "body", message: "body must be an object" }] };
  }
  return { value: input as Record<string, unknown>, errors: [] };
}

export function rejectUnknownFields(input: Record<string, unknown>, allowedFields: readonly string[]): ValidationErrorDetail[] {
  const allowed = new Set(allowedFields);
  return Object.keys(input)
    .filter((key) => !allowed.has(key))
    .map((field) => ({ field, message: `${field} is not allowed` }));
}

export function requireNonEmptyString(input: Record<string, unknown>, field: string): ValidationErrorDetail[] {
  const value = input[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    return [{ field, message: `${field} is required` }];
  }
  return [];
}

export function optionalString(input: Record<string, unknown>, field: string): ValidationErrorDetail[] {
  const value = input[field];
  if (value !== undefined && typeof value !== "string") {
    return [{ field, message: `${field} must be a string` }];
  }
  return [];
}
