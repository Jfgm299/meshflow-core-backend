import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  optionalString,
  rejectUnknownFields,
  requireNonEmptyString,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const CREATE_USER_FIELDS = ["email", "password", "displayName"] as const;

export class CreateUserRequestDto {
  @ApiProperty({ example: "user@meshflow.local" })
  email!: string;

  @ApiProperty({ minLength: 1, format: "password" })
  password!: string;

  @ApiPropertyOptional({ example: "MeshFlow User" })
  displayName?: string;

  static validate(input: unknown): ValidationResult<CreateUserRequestDto> {
    const objectResult = requireObject(input);
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, CREATE_USER_FIELDS),
      ...requireNonEmptyString(objectResult.value, "email"),
      ...requireNonEmptyString(objectResult.value, "password"),
      ...optionalString(objectResult.value, "email"),
      ...optionalString(objectResult.value, "password"),
      ...optionalString(objectResult.value, "displayName")
    ];

    if (errors.length > 0) {
      return { errors };
    }

    const dto = new CreateUserRequestDto();
    dto.email = objectResult.value.email as string;
    dto.password = objectResult.value.password as string;
    if (typeof objectResult.value.displayName === "string") {
      dto.displayName = objectResult.value.displayName;
    }
    return { value: dto, errors: [] };
  }
}
