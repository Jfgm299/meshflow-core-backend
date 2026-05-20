import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import * as cookieParser from "cookie-parser";
import { MeshFlowExceptionFilter } from "./common/errors/meshflow-exception.filter";
import { requestLoggingMiddleware } from "./common/logging/request-logging.middleware";
import { ValidatedDtoPipe } from "./common/validation/validated-dto.pipe";

export function setupApplication(app: INestApplication): void {
  app.use(cookieParser());
  app.use(requestLoggingMiddleware);
  app.useGlobalPipes(new ValidatedDtoPipe());
  app.useGlobalFilters(new MeshFlowExceptionFilter());
  setupSwagger(app);
}

function setupSwagger(app: INestApplication): void {
  const swaggerConfig = new DocumentBuilder()
    .setTitle("MeshFlow Core API")
    .setDescription("MeshFlow V1 Core Backend API")
    .setVersion("0.1.0")
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "JWT access token or MeshFlow service token, depending on endpoint."
      },
      "bearer"
    )
    .addTag("auth", "Authentication and session management")
    .addTag("users", "Admin user management")
    .addTag("settings", "Current user settings")
    .addTag("app-store", "Registry-backed app catalog")
    .addTag("my-apps", "User app lifecycle")
    .addTag("app-gateway", "Gateway to installed remote apps")
    .addTag("app-jobs", "Manual and scheduled app job execution")
    .addTag("internal-storage", "Remote app storage API")
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("docs", app, document);
}
