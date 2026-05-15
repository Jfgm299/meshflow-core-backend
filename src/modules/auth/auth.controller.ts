import { BadRequestException, Body, Controller, Get, Post, Req, Res, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AUTH_COOKIE } from "./auth.constants";
import { LoginRequestDto, RegisterRequestDto } from "./auth.dto";
import { AuthService, type LoginResult, type RefreshResult } from "./auth.service";
import type { AuthenticatedUser } from "./auth.types";
import { CurrentUser } from "./current-user.decorator";
import { JwtAuthGuard } from "./jwt-auth.guard";

interface AuthResponse {
  accessToken: string;
  user: LoginResult["user"];
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  @ApiOperation({
    summary: "Sign in with email and password",
    description:
      "Authenticates a MeshFlow user, returns a short-lived access token, and sets an HTTP-only refresh cookie scoped to /auth. Use the access token as a bearer token for user-facing endpoints."
  })
  @ApiBody({ type: LoginRequestDto })
  @ApiOkResponse({ description: "Credentials were valid; response includes an access token and public user profile." })
  @ApiBadRequestResponse({ description: "The request body is malformed or contains unknown/invalid fields." })
  @ApiUnauthorizedResponse({ description: "The email/password combination is invalid." })
  async login(
    @Body() body: LoginRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthResponse> {
    const result = await this.authService.login({
      email: body.email,
      password: body.password,
      userAgent: request.headers["user-agent"],
      ipAddress: request.ip
    });

    this.setRefreshCookie(response, result.refreshToken);

    return {
      accessToken: result.accessToken,
      user: result.user
    };
  }

  @Post("register")
  @ApiOperation({
    summary: "Register a public user account",
    description:
      "Creates a self-service user account, signs the user in immediately, returns an access token, and sets the refresh cookie. This is the public registration flow; admin-created users use POST /users instead."
  })
  @ApiBody({ type: RegisterRequestDto })
  @ApiOkResponse({ description: "The account was created and authenticated; response includes tokens/profile data." })
  @ApiBadRequestResponse({ description: "The registration payload failed validation." })
  @ApiConflictResponse({ description: "An account already exists for the provided email address." })
  async register(
    @Body() body: RegisterRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthResponse> {
    const result = await this.authService.register({
      email: body.email,
      password: body.password,
      displayName: body.displayName,
      userAgent: request.headers["user-agent"],
      ipAddress: request.ip
    });

    this.setRefreshCookie(response, result.refreshToken);

    return {
      accessToken: result.accessToken,
      user: result.user
    };
  }

  @Post("refresh")
  @ApiOperation({
    summary: "Refresh an access token",
    description:
      "Uses the HTTP-only refresh cookie issued by login/register to mint a new access token. Clients do not send the refresh token in the JSON body."
  })
  @ApiOkResponse({ description: "Refresh cookie was valid; response includes a fresh access token." })
  @ApiBadRequestResponse({ description: "The refresh cookie is missing from the request." })
  @ApiUnauthorizedResponse({ description: "The refresh token is invalid, expired, or has been revoked." })
  async refresh(@Req() request: Request): Promise<RefreshResult> {
    const refreshToken = this.getRefreshCookie(request);
    return this.authService.refresh(refreshToken);
  }

  @Post("logout")
  @ApiOperation({
    summary: "Log out the current browser session",
    description:
      "Revokes the refresh token when present and clears the MeshFlow refresh cookie. The operation is idempotent so callers can safely retry logout."
  })
  @ApiOkResponse({ description: "The refresh token was revoked when present and the cookie was cleared." })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<{ success: true }> {
    await this.authService.logout(this.getOptionalRefreshCookie(request));
    response.clearCookie(AUTH_COOKIE.REFRESH_TOKEN, { path: "/auth" });
    return { success: true };
  }

  @Get("me")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: "Get the authenticated user's profile",
    description:
      "Returns the public profile for the bearer token subject. Use this endpoint to bootstrap the frontend session after login or refresh."
  })
  @ApiOkResponse({ description: "Current user's public profile." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  async me(@CurrentUser() user: AuthenticatedUser): Promise<LoginResult["user"]> {
    return this.authService.getMe(user.id);
  }

  private setRefreshCookie(response: Response, refreshToken: string): void {
    response.cookie(AUTH_COOKIE.REFRESH_TOKEN, refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/auth",
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
  }

  private getRefreshCookie(request: Request): string {
    const refreshToken = this.getOptionalRefreshCookie(request);

    if (!refreshToken) {
      throw new BadRequestException("Refresh cookie is required");
    }

    return refreshToken;
  }

  private getOptionalRefreshCookie(request: Request): string | undefined {
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const refreshToken = cookies?.[AUTH_COOKIE.REFRESH_TOKEN];

    return typeof refreshToken === "string" ? refreshToken : undefined;
  }
}
