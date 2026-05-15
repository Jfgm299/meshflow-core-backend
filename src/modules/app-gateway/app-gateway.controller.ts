import { All, Controller, Param, Req, Res, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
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
  @ApiOperation({
    summary: "Call an installed app's backend API",
    description:
      "Use this gateway when the frontend needs to call API endpoints implemented by a specific installed app, for example reading that app's data, creating app-specific records, or triggering app-owned actions. MeshFlow first verifies that the authenticated user has an active installation for appId, then sends the request path, query, method, and body to the app version's configured backend URL. The app receives trusted MeshFlow headers such as user id, installation id, app id, request id, and app version; the gateway strips client-supplied secrets, authorization, cookies, service tokens, and x-meshflow headers so the app cannot be called with spoofed identity. This endpoint does not install, update, or uninstall apps; lifecycle actions use the /my/apps endpoints."
  })
  @ApiParam({ name: "appId", description: "Catalog app identifier for the installed app whose backend API should handle this request." })
  @ApiOkResponse({ description: "The installed app backend handled the request; status, safe headers, and body are returned from that remote app." })
  @ApiBadRequestResponse({ description: "The gateway request could not be converted into a safe remote app request." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiNotFoundResponse({ description: "The app is not actively installed for the user or the installed version has no routeable backend URL." })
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
