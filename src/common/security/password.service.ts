import { Injectable } from "@nestjs/common";
import { hash, verify, argon2id } from "argon2";

@Injectable()
export class PasswordService {
  async hashPassword(password: string): Promise<string> {
    return hash(password, { type: argon2id });
  }

  async verifyPassword(hashValue: string, password: string): Promise<boolean> {
    return verify(hashValue, password);
  }
}
