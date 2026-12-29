import { existsSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

if (!existsSync("../dist/index.html")) throw new Error("Run npm run build before packaging Workers Assets");

export default defineConfig({
  publicDir: "../dist",
  build: { outDir: ".cloudflare/dist" },
  plugins: [cloudflare()],
});
