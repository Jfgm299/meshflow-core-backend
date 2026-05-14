import { Test } from "@nestjs/testing";
import { AppModule } from "./app.module";
import { DatabaseService } from "./database/database.service";

describe("AppModule", () => {
  it("compiles the root module", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule]
    })
      .overrideProvider(DatabaseService)
      .useValue({
        ping: async () => ({ status: "up" })
      })
      .compile();

    expect(moduleRef).toBeDefined();
  });
});
