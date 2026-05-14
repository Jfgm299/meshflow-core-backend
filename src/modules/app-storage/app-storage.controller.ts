import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import {
  CurrentServiceApp,
  RequireAppScopes,
  RequireActiveAppInstallation
} from "../service-tokens/service-token.decorators";
import { ServiceTokenGuard } from "../service-tokens/service-token.guard";
import type { ServiceAppContext } from "../service-tokens/service-token.types";
import { AppStorageService } from "./app-storage.service";
import type { AppStoragePagination, AppStorageRecordView, AppStorageRequestContext, AppStorageWriteBody } from "./app-storage.types";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_OFFSET = 0;

interface StorageRouteParams {
  appId: string;
  userId: string;
  collection: string;
  recordId?: string;
}

interface StorageListQuery {
  limit?: string;
  offset?: string;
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
  @ApiCreatedResponse({ description: "Storage record created" })
  async create(
    @Param() params: StorageRouteParams,
    @Body() body: AppStorageWriteBody,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView> {
    return this.appStorageService.createRecord(this.toContext(params, serviceApp), this.getRequiredData(body));
  }

  @Get()
  @RequireAppScopes("storage:read")
  @ApiOkResponse({ description: "Storage records" })
  async list(
    @Param() params: StorageRouteParams,
    @Query() query: StorageListQuery,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView[]> {
    return this.appStorageService.listRecords(this.toContext(params, serviceApp), this.parsePagination(query));
  }

  @Get(":recordId")
  @RequireAppScopes("storage:read")
  @ApiOkResponse({ description: "Storage record" })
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
  @ApiOkResponse({ description: "Storage record updated" })
  async update(
    @Param() params: StorageRouteParams,
    @Body() body: AppStorageWriteBody,
    @CurrentServiceApp() serviceApp: ServiceAppContext
  ): Promise<AppStorageRecordView> {
    if (!params.recordId) {
      throw new BadRequestException("recordId is required");
    }

    return this.appStorageService.updateRecord(this.toContext(params, serviceApp), params.recordId, this.getRequiredData(body));
  }

  @Delete(":recordId")
  @RequireAppScopes("storage:write")
  @ApiOkResponse({ description: "Storage record soft-deleted" })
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

  private getRequiredData(body: AppStorageWriteBody): unknown {
    if (typeof body !== "object" || body === null || !("data" in body)) {
      throw new BadRequestException("data is required");
    }

    return body.data;
  }

  private parsePagination(query: StorageListQuery): AppStoragePagination {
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
