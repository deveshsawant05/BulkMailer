const ts = require("typescript");
const clean = (env) =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined));
function load(input, env, mocks = {}) {
  const output = ts.transpileModule(input, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const loaded = { exports: {} };
  const req = (x) => (Object.hasOwn(mocks, x) ? mocks[x] : require(x));
  new Function("require", "module", "exports", "process", output)(req, loaded, loaded.exports, {
    env: clean(env),
  });
  return loaded.exports;
}
module.exports = { load };
