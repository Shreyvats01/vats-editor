import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.LAB_PORT ?? 3200);
/** Browsers to test in, for example BROWSERS=chromium,phone. All of them by default. */
const wanted = process.env.BROWSERS?.split(",");

export default defineConfig({
  testDir: "./test/browser",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, screenshot: process.env.CI ? "only-on-failure" : "off" },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
    { name: "phone", use: devices["Pixel 7"] },
    { name: "iphone", use: devices["iPhone 15"] },
  ].filter(({ name }) => !wanted || wanted.includes(name)),
  webServer: {
    command: "node scripts/build-lab.mjs --serve",
    url: `http://localhost:${PORT}`,
    env: { LAB_PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
  },
});
