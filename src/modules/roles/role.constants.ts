export const ROLE_NAME = {
  ADMIN: "admin",
  USER: "user"
} as const;

export type RoleName = (typeof ROLE_NAME)[keyof typeof ROLE_NAME];
