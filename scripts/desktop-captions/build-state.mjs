import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

// Check contents even when an archive or a restored backup preserves mtimes.
function fingerprint(sources) {
  const hash = createHash("sha256").update(process.arch);
  for (const path of sources) hash.update("\0").update(readFileSync(path));
  return hash.digest("hex");
}

export function needsDesktopCaptionBuild(executable, sources) {
  const stamp = executable + ".sources";
  return !existsSync(executable) || !existsSync(stamp) ||
    readFileSync(stamp, "utf8") !== fingerprint(sources);
}

export function markDesktopCaptionBuild(executable, sources) {
  writeFileSync(executable + ".sources", fingerprint(sources));
}
