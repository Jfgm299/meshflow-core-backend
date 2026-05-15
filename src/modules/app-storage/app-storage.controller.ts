import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiUnauthorizedResponse,
  ApiTags
} from "@nestjs/swagger";
import {
  CurrentServiceApp,
  RequireAppScopes,
  RequireActiveAppInstallation
} from "../service-tokens/service-token.decorators";
import { ServiceTokenGuard } from "../service-tokens/service-token.guard";
import type { ServiceAppContext } from "../service-tokens/service-token.types";
import { AppStorageService } from "./app-storage.service";
import { AppStorageWriteDto, StorageListQueryDto } from "./app-storage.dto";
import type { AppStoragePagination, AppStorageRecordView, AppStorageRequestContext } from "./app-storage.types";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_OFFSET = 0;

interface StorageRouteParams {
  appId: string;
  userId: string;
  collection: string;
  recordId?: string;
}

@ApiTags("internal-storage")
@ApiBearerAuth()
@UseGuards(ServiceTokenGuard)
@RequireActiveAppInstallation()
@Controller("internal/storage/apps/:appId/users/:userId/collections/:collection/records")
export class AppStorageController {
  constructor(private readonly appStorageService: AppStorageService) {}

  @Post()
  @RequireAppScopes("storage:write")
  @ApiOperation({
    summary: "Create an app storage record",
    description:
      "Internal app-to-core endpoint authenticated with a service token. Creates a JSON record scoped by appId, userId, and collection after verifying the calling app has an active installation, storage:write scope, and a payload accepted by the collection schema."
  })
  @ApiParam({ name: "appId", description: "App identifier that owns the collection." })
  @ApiParam({ name: "userId", description: "User whose app-scoped storage is being accessed." })
  @ApiParam({ name: "collection", description: "Logical collection name within the app/user storage namespace." })
  @ApiBody({ type: AppStorageWriteDto })
  @ApiCreatedResponse({ description: "Storage record was created in the app/user/collection namespace." })
  @ApiBadRequestResponse({ description: "The body failed validation or did not match the collection schema." })
  @ApiUnauthorizedResponse({ description: "A valid app service bearer token is required." })
  @ApiForbiddenResponse({ description: "The service token lacks storage:write scope or the active installation requirement failed." })
  async create(
    @Param() params: StorageRouteParams,
    @Body() body: AppStorageWriteDto,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView> {
    return this.appStorageService.createRecord(this.toContext(params, serviceApp), this.getRequiredData(body));
  }

  @Get()
  @RequireAppScopes("storage:read")
  @ApiOperation({
    summary: "List app storage records",
    description:
      "Internal app-to-core read endpoint authenticated with a service token. Lists non-deleted records for one app/user/collection namespace, bounded by limit/offset pagination."
  })
  @ApiParam({ name: "appId", description: "App identifier that owns the collection." })
  @ApiParam({ name: "userId", description: "User whose app-scoped storage is being listed." })
  @ApiParam({ name: "collection", description: "Logical collection name within the app/user storage namespace." })
  @ApiQuery({ name: "limit", required: false, description: "Maximum records to return; defaults to 20 and is capped at 100." })
  @ApiQuery({ name: "offset", required: false, description: "Zero-based offset for pagination; defaults to 0." })
  @ApiOkResponse({ description: "Non-deleted storage records in the requested namespace." })
  @ApiBadRequestResponse({ description: "Pagination query values are invalid." })
  @ApiUnauthorizedResponse({ description: "A valid app service bearer token is required." })
  @ApiForbiddenResponse({ description: "The service token lacks storage:read scope or the active installation requirement failed." })
  async list(
    @Param() params: StorageRouteParams,
    @Query() query: StorageListQueryDto,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView[]> {
    return this.appStorageService.listRecords(this.toContext(params, serviceApp), this.parsePagination(query));
  }

  @Get(":recordId")
  @RequireAppScopes("storage:read")
  @ApiOperation({
    summary: "Get an app storage record",
    description:
      "Internal app-to-core read endpoint for a single non-deleted record in the app/user/collection namespace. Records outside the caller's app scope are not visible."
  })
  @ApiParam({ name: "appId", description: "App identifier that owns the collection." })
  @ApiParam({ name: "userId", description: "User whose app-scoped storage is being read." })
  @ApiParam({ name: "collection", description: "Logical collection name within the app/user storage namespace." })
  @ApiParam({ name: "recordId", description: "Storage record identifier." })
  @ApiOkResponse({ description: "The requested non-deleted storage record." })
  @ApiUnauthorizedResponse({ description: "A valid app service bearer token is required." })
  @ApiForbiddenResponse({ description: "The service token lacks storage:read scope or the active installation requirement failed." })
  @ApiNotFoundResponse({ description: "No non-deleted record exists in this namespace for recordId." })
  async get(
    @Param() params: StorageRouteParams,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView> {
    if (!params.recordId) {
      throw new BadRequestException("recordId is required");
    }

    return this.appStorageService.getRecord(this.toContext(params, serviceApp), params.recordId);
  }

  @Patch(":recordId")
  @RequireAppScopes("storage:write")
  @ApiOperation({
    summary: "Update an app storage record",
    description:
      "Internal app-to-core write endpoint that replaces the JSON payload for one non-deleted record after service-token scope checks and collection schema validation. Namespace boundaries are appId, userId, and collection."
  })
  @ApiParam({ name: "appId", description: "App identifier that owns the collection." })
  @ApiParam({ name: "userId", description: "User whose app-scoped storage is being updated." })
  @ApiParam({ name: "collection", description: "Logical collection name within the app/user storage namespace." })
  @ApiParam({ name: "recordId", description: "Storage record identifier." })
  @ApiBody({ type: AppStorageWriteDto })
  @ApiOkResponse({ description: "The storage record was updated and returned." })
  @ApiBadRequestResponse({ description: "The body failed validation or did not match the collection schema." })
  @ApiUnauthorizedResponse({ description: "A valid app service bearer token is required." })
  @ApiForbiddenResponse({ description: "The service token lacks storage:write scope or the active installation requirement failed." })
  @ApiNotFoundResponse({ description: "No non-deleted record exists in this namespace for recordId." })
  async update(
    @Param() params: StorageRouteParams,
    @Body() body: AppStorageWriteDto,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView> {
    if (!params.recordId) {
      throw new BadRequestException("recordId is required");
    }

    return this.appStorageService.updateRecord(this.toContext(params, serviceApp), params.recordId, this.getRequiredData(body));
  }

  @Delete(":recordId")
  @RequireAppScopes("storage:write")
  @ApiOperation({
    summary: "Soft-delete an app storage record",
    description:
      "Internal app-to-core write endpoint that marks a record as deleted instead of physically removing it. Soft-deleted records are excluded from list/get results for the app/user/collection namespace."
  })
  @ApiParam({ name: "appId", description: "App identifier that owns the collection." })
  @ApiParam({ name: "userId", description: "User whose app-scoped storage is being updated." })
  @ApiParam({ name: "collection", description: "Logical collection name within the app/user storage namespace." })
  @ApiParam({ name: "recordId", description: "Storage record identifier to soft-delete." })
  @ApiOkResponse({ description: "The storage record was soft-deleted and returned." })
  @ApiUnauthorizedResponse({ description: "A valid app service bearer token is required." })
  @ApiForbiddenResponse({ description: "The service token lacks storage:write scope or the active installation requirement failed." })
  @ApiNotFoundResponse({ description: "No non-deleted record exists in this namespace for recordId." })
  async delete(
    @Param() params: StorageRouteParams,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView> {
    if (!params.recordId) {
      throw new BadRequestException("recordId is required");
    }

    return this.appStorageService.deleteRecord(this.toContext(params, serviceApp), params.recordId);
  }

  private toContext(params: StorageRouteParams, serviceApp: ServiceAppContext): AppStorageRequestContext {
    return {
      appId: params.appId,
      userId: params.userId,
      collection: params.collection,
      serviceApp: {
        appDefinitionId: serviceApp.appDefinitionId,
        appId: serviceApp.appId,
        serviceTokenId: serviceApp.serviceTokenId
      }
    };
  }

  private getRequiredData(body: AppStorageWriteDto): unknown {
    return body.data;
  }

  private parsePagination(query: StorageListQueryDto): AppStoragePagination {
    return {
      limit: this.parseIntegerQueryParam("limit", query.limit, DEFAULT_LIMIT, MAX_LIMIT),
      offset: this.parseIntegerQueryParam("offset", query.offset, DEFAULT_OFFSET)
    };
  }

  private parseIntegerQueryParam(name: string, value: string | undefined, defaultValue: number, maxValue?: number): number {
    if (value === undefined) {
      return defaultValue;
    }

    if (!/^\d+$/.test(value)) {
      throw new BadRequestException(`${name} must be a non-negative integer`);
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new BadRequestException(`${name} must be a non-negative integer`);
    }

    if (maxValue !== undefined && parsed > maxValue) {
      throw new BadRequestException(`${name} must be less than or equal to ${maxValue}`);
    }

    return parsed;
  }
}
