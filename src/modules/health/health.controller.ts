import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiTags } from "@nestjs/swagger";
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
  @ApiOkResponse({ description: "Core backend is healthy" })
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
