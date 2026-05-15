import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { setupApplication } from "./app.setup";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  setupApplication(app);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();
