import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  envPrefix: "PUBLIC_",
  define: {
    "import.meta.env.PUBLIC_SITE_URL": JSON.stringify(process.env.SITE_URL || "https://taskly.iy0306.com"),
  },
  server: { port: 4321, strictPort: true, allowedHosts: ["local.taskly.iy0306.com"] },
  preview: { port: 4321, strictPort: true, allowedHosts: ["local.taskly.iy0306.com"] },
});
