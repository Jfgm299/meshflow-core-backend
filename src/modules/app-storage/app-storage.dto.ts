import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  optionalString,
  rejectUnknownFields,
  requireObject,
  type ValidationResult
} from "../../common/validation/validated-dto.pipe";

const STORAGE_WRITE_FIELDS = ["data"] as const;
const STORAGE_LIST_QUERY_FIELDS = ["limit", "offset"] as const;

export class AppStorageWriteDto {
  @ApiProperty({ description: "JSON record payload" })
  data!: unknown;

  static validate(input: unknown): ValidationResult<AppStorageWriteDto> {
    const objectResult = requireObject(input);
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = rejectUnknownFields(objectResult.value, STORAGE_WRITE_FIELDS);
    if (!("data" in objectResult.value)) {
      errors.push({ field: "data", message: "data is required" });
    }

    if (errors.length > 0) {
      return { errors };
    }

    return { value: { data: objectResult.value.data }, errors: [] };
  }
}

export class StorageListQueryDto {
  @ApiPropertyOptional({ example: "20" })
  limit?: string;

  @ApiPropertyOptional({ example: "0" })
  offset?: string;

  static validate(input: unknown): ValidationResult<StorageListQueryDto> {
    const objectResult = requireObject(input ?? {});
    if (!objectResult.value) {
      return { errors: objectResult.errors };
    }

    const errors = [
      ...rejectUnknownFields(objectResult.value, STORAGE_LIST_QUERY_FIELDS),
      ...optionalString(objectResult.value, "limit"),
      ...optionalString(objectResult.value, "offset")
    ];

    if (errors.length > 0) {
      return { errors };
    }

    const dto = new StorageListQueryDto();
    if (typeof objectResult.value.limit === "string") {
      dto.limit = objectResult.value.limit;
    }
    if (typeof objectResult.value.offset === "string") {
      dto.offset = objectResult.value.offset;
    }
    return { value: dto, errors: [] };
  }
}
