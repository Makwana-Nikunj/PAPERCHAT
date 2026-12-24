import jwt from "jsonwebtoken";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { sql } from "../db/index.js";
import cache from "../utils/cache.js";

const AUTH_USER_TTL_MS = 5 * 60 * 1000;

const verifyJwt = asyncHandler(async (req, _, next) => {
    try {
        const token = req.cookies?.accessToken || req.header("Authorization")?.replace("Bearer ", "");

        if (!token) {
            throw new ApiError(401, "Unauthorized request");
        }

        let decodedToken;
        try {
            decodedToken = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
        } catch {
            throw new ApiError(401, "Access token expired or invalid");
        }

        const cacheKey = `auth_user:${decodedToken.id}`;
        let user = cache.get(cacheKey);
        if (!user) {
            const users = await sql`SELECT id, username, email, avatar FROM users WHERE id = ${decodedToken.id}`;
            if (!users || users.length === 0) {
                throw new ApiError(401, "Invalid Access Token");
            }
            user = users[0];
            cache.set(cacheKey, user, AUTH_USER_TTL_MS);
        }

        req.user = user;
        next();
    } catch (error) {
        throw new ApiError(error?.statusCode || 401, error?.message || "Invalid access token");
    }
});

export { verifyJwt };
