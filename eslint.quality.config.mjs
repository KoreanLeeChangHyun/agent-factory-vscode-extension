// Quality rules held by a baseline ratchet in `npm run check` (scripts/check-quality.mjs); `npm run analyze:lint` lists them all.
// Adds SonarJS bug/complexity rules and a function complexity threshold on top of the lint baseline.
import sonarjs from "eslint-plugin-sonarjs";
import base from "./eslint.config.mjs";

export default [
  ...base,
  sonarjs.configs.recommended,
  { rules: { complexity: ["warn", 25] } }
];
