import { SetMetadata } from "@nestjs/common";
import type { RoleName } from "../roles/role.constants";

export const ROLES_METADATA_KEY = "roles";

export const Roles = (...roles: RoleName[]) => SetMetadata(ROLES_METADATA_KEY, roles);
