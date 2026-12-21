import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadDir = path.join(__dirname, "../../public/temp");

// Ensure upload directory exists (fixes ENOENT on Render deploys)
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + "_" + file.originalname);
    },
});

function imageFileFilter(req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const imageExt = [".jpg", ".jpeg", ".png", ".webp"];

    if (imageExt.includes(ext)) {
        return cb(null, true);
    }

    return cb(new Error(`Invalid file format for field: ${file.fieldname}`), false);
}

const ALLOWED_MEDIA_EXTS = new Set([
    ".jpg", ".jpeg", ".png", ".webp", ".gif",
    ".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v",
    ".mp3", ".wav", ".ogg", ".m4a", ".aac", ".opus", ".flac",
]);

function mediaFileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const mime = (file.mimetype || "").toLowerCase();

    if (
        mime.startsWith("image/") ||
        mime.startsWith("video/") ||
        mime.startsWith("audio/") ||
        ALLOWED_MEDIA_EXTS.has(ext)
    ) {
        return cb(null, true);
    }

    return cb(new Error(`Unsupported media file format: ${file.originalname || file.mimetype}`), false);
}

export const upload = multer({
    storage,
    fileFilter: imageFileFilter,
    limits: {
        fileSize: 10 * 1024 * 1024, // 10MB max for profile images
    },
});

export const uploadMedia = multer({
    storage,
    fileFilter: mediaFileFilter,
    limits: {
        fileSize: 100 * 1024 * 1024, // 100MB max (matches Cloudinary Free Tier video/audio cap)
        files: 10,
    },
});
