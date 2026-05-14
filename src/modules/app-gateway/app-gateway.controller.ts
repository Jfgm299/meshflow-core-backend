import { All, Controller, Param, Req, Res, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import type { AuthenticatedUser } from "../auth/auth.types";
import { AppGatewayService } from "./app-gateway.service";
import type { AppGatewayRequest, AppGatewayRouteParams } from "./app-gateway.types";

@ApiTags("app-gateway")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("apps/:appId/api")
export class AppGatewayController {
  constructor(private readonly appGatewayService: AppGatewayService) {}

  @All("*")
  async forward(
    @Param() params: AppGatewayRouteParams,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: AppGatewayRequest,
    @Res() response: Response
  ): Promise<void> {
    const gatewayResponse = await this.appGatewayService.forward(params.appId, user.id, request);

    response.status(gatewayResponse.status);
    for (const [name, value] of Object.entries(gatewayResponse.headers)) {
      response.setHeader(name, value);
    }
    response.send(gatewayResponse.body);
  }
}
