// Exercise the entry point's signal handler on Windows, where child.kill forces termination.
process.once("message", (message) => {
  if (message === "shutdown") {
    process.disconnect();
    process.emit("SIGTERM");
  }
});
