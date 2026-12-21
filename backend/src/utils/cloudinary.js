// utils/cloudinary.js
import { v2 as cloudinary } from "cloudinary";
import fs from "fs";
import path from "path";
import { ApiError } from "./ApiError.js";

const configureCloudinary = () => {
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
    });
};

const deleteLocalFile = (filePath) => {
    try {
        const normalizedPath = path.normalize(filePath);
        if (fs.existsSync(normalizedPath)) {
            fs.unlinkSync(normalizedPath);
            console.log("Local file deleted:", normalizedPath);
        }
    } catch (err) {
        console.error("Error deleting local file:", err.message);
    }
};

export const mapMediaTypeToResourceType = (mediaType = "image") => {
    if (mediaType === "video" || mediaType === "audio" || mediaType === "voice") return "video";
    if (mediaType === "file") return "raw";
    return "image";
};

export const normalizeCloudinaryError = (error) => {
    const rawMsg = String(error?.message || error?.error?.message || "");
    const httpCode = Number(error?.http_code || error?.statusCode || 0);

    if (
        httpCode === 420 ||
        httpCode === 403 ||
        /storage|quota|credit|plan limit|bandwidth|exceeded|insufficient|max.*used/i.test(rawMsg)
    ) {
        return new ApiError(
            507,
            "Cloud storage is full. Please delete some of your previous images, photos, or files first, then try again.",
            [{ code: "STORAGE_FULL" }]
        );
    }

    if (httpCode === 400 && /file size|too large|maximum/i.test(rawMsg)) {
        return new ApiError(
            413,
            "File exceeds Cloudinary free tier size limit (10 MB for images, 100 MB for video/audio)."
        );
    }

    return error;
};

export const uploadOnCloudinary = async (
    localFilePath,
    resourceType = "auto",
    folder = ""
) => {
    try {
        if (!localFilePath) return null;

        configureCloudinary();

        const response = await cloudinary.uploader.upload(localFilePath, {
            resource_type: resourceType,
            folder: folder || undefined,
        });

        deleteLocalFile(localFilePath);
        return response;
    } catch (error) {
        deleteLocalFile(localFilePath);
        throw normalizeCloudinaryError(error);
    }
};

export const deleteFromCloudinary = async (publicId, resourceType = "image") => {
    if (!publicId) return null;
    configureCloudinary();

    const candidates = [resourceType, "image", "video", "raw"].filter(
        (v, idx, arr) => v && arr.indexOf(v) === idx
    );

    let lastResponse = null;
    for (const rType of candidates) {
        try {
            const response = await cloudinary.uploader.destroy(publicId, {
                resource_type: rType,
                invalidate: true,
            });
            lastResponse = response;
            if (response?.result === "ok") {
                return response;
            }
        } catch (err) {
            console.warn(`Cloudinary delete (${rType}) failed for ${publicId}:`, err?.message);
        }
    }

    return lastResponse;
};

export const deleteAttachmentsFromCloudinary = async (attachments = []) => {
    if (!Array.isArray(attachments) || attachments.length === 0) return;
    await Promise.all(
        attachments
            .filter((att) => att?.public_id)
            .map((att) =>
                deleteFromCloudinary(att.public_id, mapMediaTypeToResourceType(att.media_type)).catch((err) => {
                    console.warn("Failed to remove Cloudinary attachment:", att.public_id, err?.message);
                })
            )
    );
};
