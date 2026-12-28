import nextVitals from "eslint-config-next/core-web-vitals";

const config = [{ ignores: [".test-work/**"] }, ...nextVitals];

export default config;
