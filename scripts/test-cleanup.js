/* Loaded by npm test into each test process: when the process exits, the connect- folders it made itself in the temp
   directory go with it. It never looks for others, which may belong to a test that is still running. A process killed
   by a signal leaves its folder, and so does a test file run without this (--import=./scripts/test-cleanup.js). */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const mine = [];
const make = fs.mkdtempSync;
fs.mkdtempSync = (...args) => {
  const made = make(...args);
  const dir = path.resolve(String(made)); // now, in case the test changes directory
  if (path.dirname(dir) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith("connect-")) mine.push(dir);
  return made;
};

process.on("exit", () => {
  for (const dir of mine) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      console.error(`Could not remove ${dir}:`, e);
    }
  }
});
