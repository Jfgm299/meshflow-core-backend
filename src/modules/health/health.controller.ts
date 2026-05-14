import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiTags } from "@nestjs/swagger";

interface HealthResponse {
  status: string;
}

@ApiTags("health")
@Controller("health")
export class HealthController {
  @Get()
  @ApiOkResponse({ description: "Core backend is healthy" })
  getHealth(): HealthResponse {
    return { status: "ok" };
  }
}
