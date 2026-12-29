// Compiles the Rust engine for the browser. Needs the Rust toolchain from rust-toolchain.toml and the
// wasm-bindgen command in the version named in crates/vats-wasm/Cargo.toml.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(packageDir, "../..");
const out = join(packageDir, "wasm");
const target = "wasm32-unknown-unknown";
const run = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} stopped with ${code}`))));
  });

const packages = ["vats-wasm", "vats-convert-wasm"];
await run("cargo", [
  ...["build", "--locked", "--release", "--target", target],
  ...packages.flatMap((name) => ["--package", name]),
]);

const wasmOpt = join(dirname(createRequire(import.meta.url).resolve("binaryen/package.json")), "bin/wasm-opt");
const optimize = async (file) => {
  await run("wasm-bindgen", [
    join("target", target, `release/${file}.wasm`),
    ...["--target", "web", "--out-dir", out, "--experimental-reset-state-function"],
  ]);
  const wasm = join(out, `${file}_bg.wasm`);
  await run("node", [wasmOpt, wasm, "-o", wasm, "-Os", "--strip-debug", "--strip-producers"]);
};
await Promise.all(packages.map((name) => optimize(name.replaceAll("-", "_"))));
