// Report-only quality analysis (`npm run analyze:lint`); not part of `npm run check`.
// Adds SonarJS bug/complexity rules and a function complexity threshold on top of the lint baseline.
import sonarjs from "eslint-plugin-sonarjs";
import base from "./eslint.config.mjs";

export default [
  ...base,
  sonarjs.configs.recommended,
  { rules: { complexity: ["warn", 25] } }
];
