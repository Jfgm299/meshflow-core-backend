import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import { DatabaseService } from "../../database/database.service";

interface HealthDependencyResponse {
  database: string;
}

interface HealthResponse {
  status: string;
  dependencies: HealthDependencyResponse;
}

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(private readonly databaseService: DatabaseService) {}

  @Get()
  @ApiOperation({
    summary: "Check core backend health",
    description:
      "Returns MeshFlow Core liveness plus dependency status for operational checks. The database dependency is pinged before reporting the response."
  })
  @ApiOkResponse({ description: "Core backend is reachable and dependency status was reported." })
  @ApiServiceUnavailableResponse({ description: "A required dependency is unavailable or failed its health check." })
  async getHealth(): Promise<HealthResponse> {
    const database = await this.databaseService.ping();

    return {
      status: "ok",
      dependencies: {
        database: database.status
      }
    };
  }
}
