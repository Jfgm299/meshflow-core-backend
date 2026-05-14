import { PasswordService } from "./password.service";

describe("PasswordService", () => {
  const service = new PasswordService();

  it("hashes and verifies passwords with argon2", async () => {
    const passwordHash = await service.hashPassword("correct-password");

    expect(passwordHash).not.toBe("correct-password");
    await expect(service.verifyPassword(passwordHash, "correct-password")).resolves.toBe(true);
    await expect(service.verifyPassword(passwordHash, "wrong-password")).resolves.toBe(false);
  });
});
