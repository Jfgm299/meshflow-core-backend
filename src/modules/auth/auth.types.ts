export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  roles: string[];
}
