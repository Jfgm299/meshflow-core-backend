import { ApiProperty } from "@nestjs/swagger";
import {
  optionalString,
  rejectUnknownFields,
  requireNonEmptyString,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const LOGIN_FIELDS = ["email", "password"] as const;
const REGISTER_FIELDS = ["email", "password", "displayName"] as const;

export class LoginRequestDto {
  @ApiProperty({ example: "admin@meshflow.local" })
  email!: string;

  @ApiProperty({ minLength: 1, format: "password", example: "change-me" })
  password!: string;

  static validate(input: unknown): ValidationResult<LoginRequestDto> {
    const objectResult = requireObject(input);
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, LOGIN_FIELDS),
      ...requireNonEmptyString(objectResult.value, "email"),
      ...requireNonEmptyString(objectResult.value, "password"),
      ...optionalString(objectResult.value, "email"),
      ...optionalString(objectResult.value, "password")
    ];

    if (errors.length > 0) {
      return { errors };
    }

    return {
      value: { email: objectResult.value.email as string, password: objectResult.value.password as string },
      errors: []
    };
  }
}

export class RegisterRequestDto {
  @ApiProperty({ example: "user@meshflow.local" })
  email!: string;

  @ApiProperty({ minLength: 1, format: "password", example: "change-me" })
  password!: string;

  @ApiProperty({ required: false, example: "MeshFlow User" })
  displayName?: string;

  static validate(input: unknown): ValidationResult<RegisterRequestDto> {
    const objectResult = requireObject(input);
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, REGISTER_FIELDS),
      ...requireNonEmptyString(objectResult.value, "email"),
      ...requireNonEmptyString(objectResult.value, "password"),
      ...optionalString(objectResult.value, "email"),
      ...optionalString(objectResult.value, "password"),
      ...optionalString(objectResult.value, "displayName")
    ];

    if (errors.length > 0) {
      return { errors };
    }

    const dto = new RegisterRequestDto();
    dto.email = objectResult.value.email as string;
    dto.password = objectResult.value.password as string;
    if (typeof objectResult.value.displayName === "string") {
      dto.displayName = objectResult.value.displayName;
    }

    return { value: dto, errors: [] };
  }
}
