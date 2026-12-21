// User-initiated, offline transcription of local audio. Never accepts a URL.
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";

const [input, model = "dist/whisper/ggml-tiny.en.bin"] = process.argv.slice(2);
const localCli = resolve("dist/whisper/whisper-cli");
if (!input || !model || ![input, model].every(file => existsSync(file) && statSync(file).isFile())) {
  console.error("Usage: npm run captions:whisper -- recording.wav ggml-base.en.bin");
  process.exit(1);
}
const audio = resolve(input);
if (existsSync(audio + ".srt")) {
  console.error("Subtitle file already exists. Move it or choose a different recording.");
  process.exit(1);
}
const result = spawnSync(existsSync(localCli) ? localCli : "whisper-cli", ["-m", resolve(model), "-f", audio, "-osrt", "-of", audio], {
  stdio: "inherit",
});
if (result.error?.code === "ENOENT") console.error("Install whisper.cpp and add whisper-cli to PATH.");
if (result.status !== 0 || !existsSync(audio + ".srt")) process.exit(1);
console.log("Import " + audio + ".srt in the Atlas side panel for this video.");
