import js from "@eslint/js"
import globals from "globals"
import tseslint from "typescript-eslint"
import { defineConfig, globalIgnores } from "eslint/config"

// Same as packages/api/eslint.config.js (web's setup without the React/Vite plugins).
export default defineConfig([
  // ! src/generated is Prisma output; coverage is vitest output
  globalIgnores(["dist", "coverage", "src/generated"]),
  {
    files: ["**/*.{ts,js}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      // `const { drop, ...rest } = obj` is how we omit a property; only that pattern is exempt
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }],
    },
  },
])
