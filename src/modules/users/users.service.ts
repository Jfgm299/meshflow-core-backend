import { ConflictException, Injectable } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { roles, userRoles, users } from "../../database/schema";
import { PasswordService } from "../../common/security/password.service";
import { CoreAppsService } from "../core-apps/core-apps.service";
import { ROLE_NAME, type RoleName } from "../roles/role.constants";
import { RolesService } from "../roles/roles.service";

export interface CreateUserInput {
  email: string;
  password: string;
  displayName?: string | undefined;
  roles?: RoleName[];
}

export interface UserPublicProfile {
  id: string;
  email: string;
  displayName: string | null;
  preferredLanguage: string;
  roles: string[];
}

export interface UserWithPassword {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string | null;
  preferredLanguage: string;
  roles: string[];
}

@Injectable()
export class UsersService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly rolesService: RolesService,
    private readonly passwordService: PasswordService,
    private readonly coreAppsService: CoreAppsService
  ) {}

  async createUser(input: CreateUserInput): Promise<UserPublicProfile> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existingUser = await this.findByEmail(normalizedEmail);

    if (existingUser) {
      throw new ConflictException("User email already exists");
    }

    const passwordHash = await this.passwordService.hashPassword(input.password);
    const requestedRoles = input.roles && input.roles.length > 0 ? input.roles : [ROLE_NAME.USER];

    const createdUser = await this.databaseService.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          passwordHash,
          displayName: input.displayName
        })
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          preferredLanguage: users.preferredLanguage
        });

      if (!user) {
        throw new Error("Failed to create user");
      }

      for (const roleName of requestedRoles) {
        const role = await this.rolesService.ensureRole(roleName);
        await tx.insert(userRoles).values({ userId: user.id, roleId: role.id }).onConflictDoNothing();
      }

      await this.coreAppsService.installCoreAppsForUser(user.id, tx);

      return user;
    });

    return this.getPublicProfile(createdUser.id);
  }

  async getPublicProfile(userId: string): Promise<UserPublicProfile> {
    const user = await this.findById(userId);

    if (!user) {
      throw new Error("User not found");
    }

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      preferredLanguage: user.preferredLanguage,
      roles: user.roles
    };
  }

  async findByEmail(email: string): Promise<UserWithPassword | undefined> {
    const normalizedEmail = email.trim().toLowerCase();
    const [user] = await this.databaseService.db
      .select({
        id: users.id,
        email: users.email,
        passwordHash: users.passwordHash,
        displayName: users.displayName,
        preferredLanguage: users.preferredLanguage
      })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user) {
      return undefined;
    }

    return {
      ...user,
      roles: await this.getUserRoles(user.id)
    };
  }

  async findById(userId: string): Promise<UserWithPassword | undefined> {
    const [user] = await this.databaseService.db
      .select({
        id: users.id,
        email: users.email,
        passwordHash: users.passwordHash,
        displayName: users.displayName,
        preferredLanguage: users.preferredLanguage
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      return undefined;
    }

    return {
      ...user,
      roles: await this.getUserRoles(user.id)
    };
  }

  private async getUserRoles(userId: string): Promise<string[]> {
    const assignedRoles = await this.databaseService.db
      .select({ name: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(and(eq(userRoles.userId, userId)));

    return assignedRoles.map((role) => role.name);
  }
}
