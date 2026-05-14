import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { roles } from "../../database/schema";
import { ROLE_NAME, type RoleName } from "./role.constants";

interface RoleRecord {
  id: string;
  name: string;
}

@Injectable()
export class RolesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async ensureBaseRoles(): Promise<void> {
    await Promise.all([this.ensureRole(ROLE_NAME.ADMIN), this.ensureRole(ROLE_NAME.USER)]);
  }

  async ensureRole(name: RoleName): Promise<RoleRecord> {
    const existingRole = await this.findByName(name);

    if (existingRole) {
      return existingRole;
    }

    const [createdRole] = await this.databaseService.db
      .insert(roles)
      .values({ name })
      .onConflictDoNothing({ target: roles.name })
      .returning({ id: roles.id, name: roles.name });

    if (createdRole) {
      return createdRole;
    }

    const role = await this.findByName(name);

    if (!role) {
      throw new Error(`Failed to ensure role ${name}`);
    }

    return role;
  }

  async findByName(name: RoleName): Promise<RoleRecord | undefined> {
    const [role] = await this.databaseService.db
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(eq(roles.name, name))
      .limit(1);

    return role;
  }
}
