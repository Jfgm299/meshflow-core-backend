import { BadRequestException, Body, Controller, Get, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AUTH_COOKIE } from "./auth.constants";
import { AuthService, type LoginResult, type RefreshResult } from "./auth.service";
import type { AuthenticatedUser } from "./auth.types";
import { CurrentUser } from "./current-user.decorator";
import { JwtAuthGuard } from "./jwt-auth.guard";

interface LoginRequestBody {
  email?: string;
  password?: string;
}

interface AuthResponse {
  accessToken: string;
  user: LoginResult["user"];
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  @ApiOkResponse({ description: "User logged in" })
  async login(
    @Body() body: LoginRequestBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthResponse> {
    if (!body.email || !body.password) {
      throw new BadRequestException("email and password are required");
    }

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

  @Post("refresh")
  @ApiOkResponse({ description: "Access token refreshed" })
  async refresh(@Req() request: Request): Promise<RefreshResult> {
    const refreshToken = this.getRefreshCookie(request);
    return this.authService.refresh(refreshToken);
  }

  @Post("logout")
  @ApiOkResponse({ description: "User logged out" })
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
  @ApiOkResponse({ description: "Current user" })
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
