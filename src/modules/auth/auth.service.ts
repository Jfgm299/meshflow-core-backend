import { randomBytes, createHash } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { and, eq, isNull } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { userSessions } from "../../database/schema";
import { PasswordService } from "../../common/security/password.service";
import { UsersService, type UserPublicProfile } from "../users/users.service";
import type { AccessTokenPayload } from "./auth.types";

export interface LoginInput {
  email: string;
  password: string;
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
}

export interface RegisterInput extends LoginInput {
  displayName?: string | undefined;
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: UserPublicProfile;
}

export interface RefreshResult {
  accessToken: string;
  user: UserPublicProfile;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly usersService: UsersService,
    private readonly passwordService: PasswordService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService
  ) {}

  async login(input: LoginInput): Promise<LoginResult> {
    const user = await this.usersService.findByEmail(input.email);

    if (!user) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const passwordMatches = await this.passwordService.verifyPassword(user.passwordHash, input.password);

    if (!passwordMatches) {
      throw new UnauthorizedException("Invalid credentials");
    }

    return this.createLoginResult(user, input);
  }

  async register(input: RegisterInput): Promise<LoginResult> {
    const createdUser = await this.usersService.createUser({
      email: input.email,
      password: input.password,
      displayName: input.displayName
    });
    const user = await this.usersService.findById(createdUser.id);

    if (!user) {
      throw new Error("Registered user could not be loaded");
    }

    return this.createLoginResult(user, input);
  }

  async refresh(refreshToken: string): Promise<RefreshResult> {
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const [session] = await this.databaseService.db
      .select({
        id: userSessions.id,
        userId: userSessions.userId,
        expiresAt: userSessions.expiresAt
      })
      .from(userSessions)
      .where(and(eq(userSessions.refreshTokenHash, refreshTokenHash), isNull(userSessions.revokedAt)))
      .limit(1);

    if (!session || session.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException("Refresh session is invalid");
    }

    const user = await this.usersService.findById(session.userId);

    if (!user) {
      throw new UnauthorizedException("Refresh session user is invalid");
    }

    return {
      accessToken: await this.createAccessToken(user),
      user: this.toPublicProfile(user)
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) {
      return;
    }

    const refreshTokenHash = this.hashRefreshToken(refreshToken);

    await this.databaseService.db
      .update(userSessions)
      .set({ revokedAt: new Date(), updatedAt: new Date() })
      .where(eq(userSessions.refreshTokenHash, refreshTokenHash));
  }

  async getMe(userId: string): Promise<UserPublicProfile> {
    return this.usersService.getPublicProfile(userId);
  }

  private async createAccessToken(user: { id: string; email: string; roles: string[] }): Promise<string> {
    const payload: AccessTokenPayload = {
      sub: user.id,
      email: user.email,
      roles: user.roles
    };

    return this.jwtService.signAsync(payload, {
      secret: this.configService.getOrThrow<string>("jwtAccessSecret"),
      expiresIn: this.configService.get<number>("jwtAccessTtlSeconds") ?? 900
    });
  }

  private createRefreshToken(): string {
    return randomBytes(48).toString("base64url");
  }

  private async createLoginResult(
    user: { id: string; email: string; displayName: string | null; preferredLanguage: string; roles: string[] },
    input: { userAgent?: string | undefined; ipAddress?: string | undefined }
  ): Promise<LoginResult> {
    const refreshToken = this.createRefreshToken();
    const refreshTokenHash = this.hashRefreshToken(refreshToken);
    const expiresAt = this.getRefreshExpiresAt();

    await this.databaseService.db.insert(userSessions).values({
      userId: user.id,
      refreshTokenHash,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      expiresAt
    });

    return {
      accessToken: await this.createAccessToken(user),
      refreshToken,
      user: this.toPublicProfile(user)
    };
  }

  private hashRefreshToken(refreshToken: string): string {
    return createHash("sha256").update(refreshToken).digest("hex");
  }

  private getRefreshExpiresAt(): Date {
    const days = this.configService.get<number>("refreshSessionTtlDays") ?? 30;
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + days);
    return expiresAt;
  }

  private toPublicProfile(user: {
    id: string;
    email: string;
    displayName: string | null;
    preferredLanguage: string;
    roles: string[];
  }): UserPublicProfile {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      preferredLanguage: user.preferredLanguage,
      roles: user.roles
    };
  }
}
