import { defineConfig } from "vitest/config";

// Next.js wants JSX left alone in tsconfig.json. The tests have no Next.js to turn it into code.
export default defineConfig({ oxc: { jsx: { runtime: "automatic" } } });
