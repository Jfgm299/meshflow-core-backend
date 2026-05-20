import { Body, Controller, Param, Post, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import type { AuthenticatedUser } from "../auth/auth.types";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { ROLE_NAME } from "../roles/role.constants";
import { ManualAppJobRunRequestDto } from "./app-jobs.dto";
import { AppJobsService } from "./app-jobs.service";
import type { AppJobRun } from "./app-jobs.types";

@ApiTags("app-jobs")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(ROLE_NAME.ADMIN)
@Controller("app-jobs")
export class AppJobsController {
  constructor(private readonly appJobsService: AppJobsService) {}

  @Post(":jobDefinitionId/run")
  @ApiOperation({
    summary: "Run one app job manually",
    description:
      "Admin-only endpoint that executes one manifest-declared job for one active app installation. MeshFlow creates an idempotent run record, sends only trusted MeshFlow context headers to the remote app, and stores safe execution metadata without persisting response bodies or full headers. Provide runKey when callers need retry-safe idempotency; reusing the same runKey for the same job and installation returns a conflict and does not call the remote app twice."
  })
  @ApiParam({ name: "jobDefinitionId", description: "Database id of the manifest-declared app job definition." })
  @ApiBody({ type: ManualAppJobRunRequestDto })
  @ApiCreatedResponse({ description: "The manual job run record after remote execution completed or failed." })
  @ApiUnauthorizedResponse({ description: "A valid bearer access token is required." })
  @ApiForbiddenResponse({ description: "The user is not an admin or the installation/job is not active for this app version." })
  @ApiNotFoundResponse({ description: "The job run record could not be found during transition." })
  @ApiConflictResponse({ description: "The runKey already exists for this job definition and installation." })
  async runManualJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param("jobDefinitionId") jobDefinitionId: string,
    @Body() body: ManualAppJobRunRequestDto
  ): Promise<AppJobRun> {
    return this.appJobsService.executeManualRun({
      jobDefinitionId,
      installationId: body.installationId,
      requestedByUserId: user.id,
      ...(body.runKey === undefined ? {} : { runKey: body.runKey })
    });
  }
}
