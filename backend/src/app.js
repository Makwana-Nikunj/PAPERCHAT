import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import compression from "compression";
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { initChatSocket } from "./sockets/chat.sockets.js";
import performanceMiddleware from "./middleware/performance.middleware.js";
const app = express();
app.set("trust proxy", 1);
const server = createServer(app);

const defaultOrigins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "https://localhost",
    "http://localhost",
    "capacitor://localhost",
    "https://paperchat-zeta.vercel.app",
    "https://chattly-theta.vercel.app",
];
const allowedOrigins = process.env.CORS_ORIGIN
    ? [...defaultOrigins, ...process.env.CORS_ORIGIN.split(",").map(o => o.trim().replace(/\/$/, ""))]
    : defaultOrigins;

app.use(
    cors({
        origin: function (origin, callback) {
            // allow requests with no origin (like mobile apps or curl requests)
            if (!origin) return callback(null, true);
            if (allowedOrigins.indexOf(origin) !== -1 || allowedOrigins.includes("*")) {
                callback(null, true);
            } else {
                console.warn(`Blocked CORS request from origin: ${origin}`);
                callback(new Error('Not allowed by CORS'));
            }
        },
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
        credentials: true,
        optionsSuccessStatus: 200 // Some legacy browsers choke on 204
    })
);
app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(cookieParser());
app.use(compression());
app.use(performanceMiddleware);





import userRouter from "./routes/user.routes.js";
import chatRouter from "./routes/chats.routes.js";
import messageRouter from "./routes/messages.routes.js";
import requestRouter from "./routes/requests.routes.js";
import callRouter from "./routes/calls.routes.js";
import notificationRouter from "./routes/notifications.routes.js";

app.use("/api/users", userRouter);
app.use("/api/chats", chatRouter);
app.use("/api/messages", messageRouter);
app.use("/api/requests", requestRouter);
app.use("/api/calls", callRouter);
app.use("/api/notifications", notificationRouter);

// Health check endpoint for keep-alive pings
app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "ok", uptime: process.uptime() });
});


const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        methods: ["GET", "POST"],
    },
});

initChatSocket(io);

// Global error handler — converts ApiError & MulterError to JSON response
app.use((err, req, res, next) => {
    let statusCode = err.statusCode || 500;
    let message = err.message || "Something went wrong";

    if (err.name === "MulterError") {
        if (err.code === "LIMIT_FILE_SIZE") {
            statusCode = 413;
            const isAvatar = req.originalUrl?.includes("avatar");
            message = isAvatar
                ? "Profile image must be 10 MB or less."
                : "File is too large. Maximum size is 100 MB (10 MB for images).";
        } else {
            statusCode = 400;
        }
    }

    res.status(statusCode).json({
        statusCode,
        data: null,
        message,
        success: false,
        errors: err.errors || [],
    });
});

// Keep-alive self-ping — prevents cold starts on Render free tier
import { keepAlive } from "./utils/keepAlive.js";
keepAlive();

export { server };
