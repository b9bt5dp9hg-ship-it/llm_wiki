import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const root = path.resolve(__dirname, "../..")

// The project root stays the same so that Tailwind sees all components.
export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.join(root, "src") } },
  define: { __APP_VERSION__: JSON.stringify("preview") },
  build: { outDir: "dist-code-preview", emptyOutDir: true, rollupOptions: { input: path.join(__dirname, "index.html") } },
})
