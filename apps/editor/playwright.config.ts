import { defineConfig, devices } from "@playwright/test";
import { version } from "./test/version-2";

const PORT = Number(process.env.DEMO_PORT ?? 3300);
/** Browsers to test in, for example BROWSERS=chromium,phone. All of them by default. */
const wanted = process.env.BROWSERS?.split(",");

const browsers = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
  phone: devices["Pixel 7"],
  iphone: devices["iPhone 15"],
};
/** Only Chromium lets a test read the clipboard. */
const permissions = ["clipboard-read", "clipboard-write"];
const isPhone = (name: string) => name === "phone" || name === "iphone";

const projects = Object.entries(browsers)
  .filter(([name]) => !wanted || wanted.includes(name))
  .flatMap(([name, device]) => {
    const use = { ...device, ...(name === "chromium" && { permissions }) };
    return [
      { name, use, testIgnore: isPhone(name) ? /desktop/ : /phone/ },
      // What version 1 got wrong has to work in version 2 as well.
      ...(isPhone(name)
        ? []
        : [
            {
              name: `${name}-version-1-specs`,
              testDir: "../web/e2e",
              grepInvert: /@v1/,
              use: { ...use, version },
            },
          ]),
    ];
  });

export default defineConfig<{ version: typeof version }>({
  testDir: "./test",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, colorScheme: "light" },
  projects,
  webServer: {
    command: "node scripts/build.mjs --serve",
    url: `http://localhost:${PORT}`,
    env: { DEMO_PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
  },
});
