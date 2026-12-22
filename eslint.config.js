import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "node_modules/", "context/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { console: "readonly", process: "readonly" } },
  },
  {
    // Shell scripts inside template literals: escaping every `$`, not only the ones that
    // JavaScript would interpolate, is what keeps them readable and safe to edit.
    files: ["src/core/completion.ts"],
    rules: { "no-useless-escape": "off" },
  },
);
