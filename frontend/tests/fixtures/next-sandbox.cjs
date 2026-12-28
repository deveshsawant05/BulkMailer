const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

const frontend = path.resolve(__dirname, "../..");
const next = require.resolve("next/dist/bin/next");
const marker = () => randomBytes(16).toString("hex");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

function availablePort() {
  const requester = http.createServer();
  return new Promise((resolve, reject) => {
    requester.once("error", reject);
    requester.listen(0, "127.0.0.1", () => {
      const { port } = requester.address();
      requester.close(() => resolve(port));
    });
  });
}

async function sandbox() {
  const scratch = path.join(frontend, ".test-work");
  fs.mkdirSync(scratch, { recursive: true });
  const cwd = fs.mkdtempSync(path.join(scratch, "next-"));
  for (const entry of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next.config.mjs",
    "postcss.config.mjs",
    "eslint.config.mjs",
  ]) {
    fs.cpSync(path.join(frontend, entry), path.join(cwd, entry), {
      recursive: true,
      filter: (source) => !path.basename(source).toLowerCase().startsWith(".env"),
    });
  }

  const font = fs.readFileSync(path.join(frontend, "src/fonts/GentySans-Regular.woff2"));
  const local = http.createServer((request, response) => {
    if (request.url !== "/fixture.woff2") return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": "font/woff2" }).end(font);
  });
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  const address = `http://127.0.0.1:${local.address().port}`;
  const css = `/* latin */\n@font-face { font-family: 'Montserrat'; font-style: normal; font-weight: 100 900; font-display: swap; src: url(${address}/fixture.woff2) format('woff2'); }`;
  const fontResponse = {
    "https://fonts.googleapis.com/css2?family=Montserrat:wght@100..900&display=swap": css,
  };
  const fontMock = path.join(cwd, "fonts.cjs");
  fs.writeFileSync(
    fontMock,
    `module.exports = new Proxy(${JSON.stringify(fontResponse)}, {get: (all, key) => all[key] || ${JSON.stringify(css)}});`,
  );

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|SYSTEMROOT|SYSTEMDRIVE|TEMP|TMP|COMSPEC|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|PATHEXT|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|WINDIR)$/i.test(
        key,
      ),
    ),
  );
  Object.assign(env, {
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fontMock.replaceAll("\\", "/"),
    NODE_OPTIONS: `--require "${path.join(__dirname, "offline-network.cjs").replaceAll("\\", "/")}"`,
    npm_config_registry: `${address}/`,
    npm_config_offline: "true",
    HTTP_PROXY: "http://127.0.0.1:1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: "localhost,127.0.0.1,::1",
  });

  const children = new Set();
  const windows = process.platform === "win32";
  function launch(args, settings = {}, executable = next) {
    const child = spawn(process.execPath, [executable, ...args], {
      cwd,
      env: { ...env, ...settings },
      windowsHide: true,
      detached: !windows,
    });
    let log = "";
    child.stdout.on("data", (chunk) => {
      log += chunk;
    });
    child.stderr.on("data", (chunk) => {
      log += chunk;
    });
    const exited = once(child, "close").then(([code]) => code);
    async function stop() {
      children.delete(stop);
      if (child.exitCode === null && child.signalCode === null) {
        if (windows)
          spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
        else process.kill(-child.pid, "SIGTERM");
      }
      await exited;
    }
    children.add(stop);
    return { child, exited, stop, log: () => log };
  }

  const publicConfig = {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_" + "synthetic_" + marker(),
  };
  function dotenv(file, values) {
    fs.writeFileSync(
      path.join(cwd, file),
      Object.entries(values)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n") + "\n",
    );
  }
  async function close() {
    await Promise.all([...children].map((stop) => stop()));
    local.closeAllConnections();
    await new Promise((resolve) => local.close(resolve));
    await fs.promises.rm(cwd, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
  }
  return { cwd, publicConfig, launch, dotenv, close };
}

async function waitFor(action, message, timeout = 45000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const result = await action();
    if (result) return result;
    await delay(200);
  }
  throw new Error(message);
}

async function finished(process, timeout = 180000) {
  const timer = AbortSignal.timeout(timeout);
  try {
    return await Promise.race([
      process.exited,
      once(timer, "abort").then(() => {
        throw new Error("Next.js command timed out");
      }),
    ]);
  } finally {
    await process.stop();
  }
}

module.exports = { availablePort, finished, marker, sandbox, waitFor, walk };
