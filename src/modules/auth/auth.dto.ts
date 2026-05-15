import { ApiProperty } from "@nestjs/swagger";
import {
  optionalString,
  rejectUnknownFields,
  requireNonEmptyString,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const LOGIN_FIELDS = ["email", "password"] as const;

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
