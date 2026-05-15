import type { Request } from "express";

export const REQUEST_ID_HEADER = "x-request-id";

export interface MeshFlowRequestUser {
  id: string;
}

export interface MeshFlowRequest extends Request {
  requestId?: string;
  user?: MeshFlowRequestUser;
  serviceApp?: {
    appId: string;
  };
}
