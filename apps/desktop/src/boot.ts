// DesktopUpdates validates the packaged feed and honors machine policy and opt-outs.
process.env.T3CODE_TELEMETRY_ENABLED = "false";
require("./compileCache.cjs");
require("./main.cjs");
