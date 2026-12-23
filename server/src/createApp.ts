import * as Sentry from "@sentry/node";
import express from "express";
import partials from "express-partials";
import compression from "compression";
import cors from "cors";
import api from "./routes/API/index";
import thronesdb from "./routes/thronesdb/index";
import webhooks from "./routes/webhooks";
import auth from "./routes/auth/index";
import swaggerRouter from "./swagger";
import cookieParser from "cookie-parser";
import { errorHandler } from "./errors";
import { StatusCodes } from "http-status-codes";
import { isCelebrateError } from "celebrate";
import { isApiError } from "./types";

export function createApp() {
    const app = express();

    // Register global middleware
    app.use(
        cors({
            origin: process.env.CLIENT_HOST,
            credentials: true
        })
    );
    app.use(partials());
    app.use(
        express.json({
            // Only a webhook's signature is checked against the bytes it was sent
            verify: (req: express.Request, _res, buf) => {
                if (req.originalUrl.startsWith("/webhooks")) {
                    req.rawBody = buf;
                }
            }
        })
    );
    app.use(cookieParser());

    // Register relevant endpoints
    app.use("/api", api);
    app.use("/thronesdb", thronesdb);
    app.use("/webhooks", webhooks);
    app.use("/auth", auth);

    // Register swagger (WIP)
    app.use(swaggerRouter);

    app.use(compression());

    // Handle errors & catch-all not found
    Sentry.setupExpressErrorHandler(app, {
        shouldHandleError: (err) => !isCelebrateError(err) && !isApiError(err)
    });
    app.use(errorHandler);
    app.use((req, res) => {
        res.status(StatusCodes.NOT_FOUND).send("Not Found");
    });

    return app;
}
