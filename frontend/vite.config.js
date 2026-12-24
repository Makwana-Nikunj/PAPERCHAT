import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const apkSourcePath = path.resolve(__dirname, 'apk/chattly.apk')
const gradleFilePath = path.resolve(__dirname, 'android/app/build.gradle')

function readGradleVersion() {
  try {
    const text = fs.readFileSync(gradleFilePath, 'utf8')
    const nameMatch = text.match(/versionName\s+"([^"]+)"/)
    const codeMatch = text.match(/versionCode\s+(\d+)/)
    return {
      versionName: nameMatch ? nameMatch[1] : '1.0',
      versionCode: codeMatch ? Number(codeMatch[1]) : 1,
    }
  } catch {
    return { versionName: '1.0', versionCode: 1 }
  }
}

function getApkMeta() {
  const { versionName, versionCode } = readGradleVersion()
  if (!fs.existsSync(apkSourcePath)) {
    return { available: false, versionName, versionCode, hash: 'dev', size: 0, updatedAt: null }
  }
  const stat = fs.statSync(apkSourcePath)
  const buf = fs.readFileSync(apkSourcePath)
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10)
  return {
    available: true,
    versionName,
    versionCode,
    hash,
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
  }
}

function serveAndBundleApkPlugin() {
  return {
    name: 'chattly-apk-plugin',
    config() {
      const meta = getApkMeta()
      return {
        define: {
          'import.meta.env.VITE_APK_HASH': JSON.stringify(meta.hash),
          'import.meta.env.VITE_APK_VERSION': JSON.stringify(meta.versionName),
          'import.meta.env.VITE_APK_SIZE': JSON.stringify(String(meta.size)),
        },
      }
    },
    configureServer(server) {
      server.middlewares.use('/apk-meta.json', (req, res) => {
        const meta = getApkMeta()
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify(meta))
      })

      server.middlewares.use('/chattly.apk', (req, res, next) => {
        if (!fs.existsSync(apkSourcePath)) return next()
        const stat = fs.statSync(apkSourcePath)
        res.setHeader('Content-Type', 'application/vnd.android.package-archive')
        res.setHeader('Content-Disposition', 'attachment; filename="chattly.apk"')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Length', stat.size)
        fs.createReadStream(apkSourcePath).pipe(res)
      })
    },
    closeBundle() {
      if (process.env.SKIP_APK_BUNDLE === '1') return
      const meta = getApkMeta()
      const distDir = path.resolve(__dirname, 'dist')
      fs.mkdirSync(distDir, { recursive: true })
      fs.writeFileSync(path.join(distDir, 'apk-meta.json'), JSON.stringify(meta, null, 2))
      if (fs.existsSync(apkSourcePath)) {
        fs.copyFileSync(apkSourcePath, path.join(distDir, 'chattly.apk'))
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), serveAndBundleApkPlugin()],
})
