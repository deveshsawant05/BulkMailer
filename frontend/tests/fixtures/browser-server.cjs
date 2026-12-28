const { finished, sandbox, waitFor } = require("./next-sandbox.cjs");

module.exports = async function startBrowserServer(config) {
  const app = await sandbox();
  try {
    const build = process.env.npm_execpath
      ? app.launch(["run", "build"], app.publicConfig, process.env.npm_execpath)
      : app.launch(["build"], app.publicConfig);
    if ((await finished(build)) !== 0) throw new Error(build.log());
    const port = new URL(config.projects[0].use.baseURL).port;
    const server = app.launch(["start", "--hostname", "127.0.0.1", "--port", String(port)], {
      ...app.publicConfig,
      AUTH_APP_ORIGIN: `https://127.0.0.1:${port}`,
    });
    await waitFor(() => {
      if (server.child.exitCode !== null) throw new Error(server.log());
      return server.log().includes("Ready");
    }, "Local test server failed to start");
    return () => app.close();
  } catch (error) {
    await app.close();
    throw error;
  }
};
