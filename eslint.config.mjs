import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

/**
 * ESLint flat config (ESLint 9+ dropped `.eslintrc.json`). `eslint-config-next`
 * ships flat-config arrays from v16, so the old `extends` strings map onto
 * plain spreads here.
 */
const config = [
  {
    ignores: [".next/**", "out/**", "build/**", "next-env.d.ts"],
  },
  ...nextCoreWebVitals,
  ...nextTypeScript,
  {
    // The e2e harnesses are plain CommonJS Node scripts, not bundled modules.
    files: ["**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
];

export default config;
