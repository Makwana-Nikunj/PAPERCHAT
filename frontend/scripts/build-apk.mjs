import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const androidDir = path.join(frontendDir, "android");

const env = { ...process.env, SKIP_APK_BUNDLE: "1" };

// Use JDK 21 if JAVA_HOME is missing or points to Android Studio JBR 25 (incompatible with Gradle 8.11.1 Groovy)
const fallbackJdk21 = path.join(process.env.USERPROFILE || "", ".jdks", "jbr-21.0.13.1");
if (process.platform === "win32" && fs.existsSync(fallbackJdk21)) {
    const curJava = process.env.JAVA_HOME || "";
    if (!curJava || curJava.includes("Android Studio\\jbr")) {
        env.JAVA_HOME = fallbackJdk21;
    }
}

execSync("node scripts/android-sync.mjs", { cwd: frontendDir, stdio: "inherit", env });

const gradlew = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
execSync(`${gradlew} assembleDebug --console=plain`, { cwd: androidDir, stdio: "inherit", env });

// Rebuild web dist so dist/chattly.apk & dist/apk-meta.json reflect the new APK immediately
execSync("npx vite build", { cwd: frontendDir, stdio: "inherit", env: process.env });
