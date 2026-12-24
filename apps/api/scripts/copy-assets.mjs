import { cpSync } from "node:fs";

cpSync(new URL("../src/email/copy", import.meta.url), new URL("../dist/email/copy", import.meta.url), { recursive: true });
