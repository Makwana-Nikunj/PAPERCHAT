import { execSync } from "node:child_process";

const env = { ...process.env, SKIP_APK_BUNDLE: "1" };

execSync("npx vite build", { stdio: "inherit", env });
execSync("npx cap sync android", { stdio: "inherit", env });
