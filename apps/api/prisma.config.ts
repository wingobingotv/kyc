import { defineConfig } from "prisma/config";

// Migrations run as the owner role. The service itself connects as kyc_app, which row-level security applies to.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.MIGRATE_DATABASE_URL ?? "" },
});
