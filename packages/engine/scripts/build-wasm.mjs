// Compiles the Rust engine for the browser. Needs the Rust toolchain from rust-toolchain.toml and the
// wasm-bindgen command in the version named in crates/vats-wasm/Cargo.toml.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(packageDir, "../..");
const out = join(packageDir, "wasm");
const target = "wasm32-unknown-unknown";
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });

run("cargo", ["build", "--locked", "--release", "--package", "vats-wasm", "--target", target]);
run("wasm-bindgen", [
  join("target", target, "release/vats_wasm.wasm"),
  ...["--target", "web", "--out-dir", out, "--experimental-reset-state-function"],
]);

const wasm = join(out, "vats_wasm_bg.wasm");
const wasmOpt = join(dirname(createRequire(import.meta.url).resolve("binaryen/package.json")), "bin/wasm-opt");
run("node", [wasmOpt, wasm, "-o", wasm, "-Os", "--strip-debug", "--strip-producers"]);
