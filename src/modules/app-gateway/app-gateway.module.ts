import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { DatabaseModule } from "../../database/database.module";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { AppGatewayController } from "./app-gateway.controller";
import { AppGatewayService } from "./app-gateway.service";

@Module({
  imports: [DatabaseModule, AuthModule, AuditModule, JwtModule],
  controllers: [AppGatewayController],
  providers: [AppGatewayService]
})
export class AppGatewayModule {}
