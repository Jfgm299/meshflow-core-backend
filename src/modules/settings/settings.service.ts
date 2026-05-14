import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { DatabaseService } from "../../database/database.service";
import { users } from "../../database/schema";

export interface UserSettingsProfile {
  preferredLanguage: string;
}

@Injectable()
export class SettingsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getUserSettings(userId: string): Promise<UserSettingsProfile> {
    const [user] = await this.databaseService.db
      .select({ preferredLanguage: users.preferredLanguage })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new Error("User not found");
    }

    return { preferredLanguage: user.preferredLanguage };
  }

  async updateUserSettings(userId: string, input: UserSettingsProfile): Promise<UserSettingsProfile> {
    const [updatedUser] = await this.databaseService.db
      .update(users)
      .set({ preferredLanguage: input.preferredLanguage, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning({ preferredLanguage: users.preferredLanguage });

    if (!updatedUser) {
      throw new Error("User not found");
    }

    return { preferredLanguage: updatedUser.preferredLanguage };
  }
}
