import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import type { Request } from "express";
import { AUTH_HEADER, TOKEN_PREFIX } from "./auth.constants";
import type { AccessTokenPayload, AuthenticatedUser } from "./auth.types";

interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers[AUTH_HEADER.AUTHORIZATION];

    if (typeof authorization !== "string" || !authorization.startsWith(TOKEN_PREFIX.BEARER)) {
      throw new UnauthorizedException("Missing bearer token");
    }

    const token = authorization.slice(TOKEN_PREFIX.BEARER.length);

    try {
      const payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.configService.getOrThrow<string>("JWT_ACCESS_SECRET")
      });

      request.user = {
        id: payload.sub,
        email: payload.email,
        roles: payload.roles
      };

      return true;
    } catch {
      throw new UnauthorizedException("Invalid bearer token");
    }
  }
}
