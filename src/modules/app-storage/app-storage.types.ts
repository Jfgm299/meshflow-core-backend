export interface AppStorageRecordView {
  id: string;
  appId: string;
  userId: string;
  collection: string;
  data: unknown;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface AppStorageWriteBody {
  data?: unknown;
}

export interface AppStoragePagination {
  limit: number;
  offset: number;
}

export interface AppStorageRequestContext {
  appId: string;
  userId: string;
  collection: string;
  serviceApp: {
    appDefinitionId: string;
    appId: string;
    serviceTokenId: string;
  };
}
