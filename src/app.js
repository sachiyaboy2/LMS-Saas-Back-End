import express from "express";
import helmet from "helmet";
import session from "express-session";
import MongoStore from "connect-mongo";
import mongoose from "mongoose";

import routes from "./routes/index.js";
import { loadSession } from "./middleware/auth.js";
import { csrfProtection } from "./middleware/csrf.js";
import { createRateLimits } from "./middleware/rateLimit.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";

const EIGHT_HOURS = 8 * 60 * 60 * 1000;

/**
 * Build the real Express app. Tests use this exact app against a real
 * disposable MongoDB - authorization is never mocked.
 */
export function createApp({ config, storage }) {
  const app = express();

  app.locals.config = config;
  app.locals.storage = storage;

  app.disable("x-powered-by");
  if (config.trustProxy) app.set("trust proxy", 1);

  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));
  app.use("/api", (req, res, next) => {
    if (
      ["/health", "/ready"].includes(req.path) ||
      mongoose.connection.readyState === 1
    )
      return next();
    res
      .status(503)
      .json({
        error: {
          code: "NOT_READY",
          message: "The database is not connected. Try again shortly.",
        },
      });
  });

  // Share the application's Mongo client so closing it also closes the session
  // store. A second client would outlive a disposable test database.
  const existingClient =
    mongoose.connection.readyState === 1
      ? mongoose.connection.getClient()
      : null;

  const sessionStore = MongoStore.create({
    ...(existingClient
      ? { client: existingClient }
      : { mongoUrl: config.mongoUri }),
    collectionName: "sessions",
    ttl: EIGHT_HOURS / 1000,
  });

  // A request already in flight can finish after logout or session
  // regeneration. Its deleted session must stay deleted.
  const touch = sessionStore.touch.bind(sessionStore);
  sessionStore.touch = (id, data, callback) =>
    touch(id, data, (error) =>
      callback(error?.message === "Unable to find the session to touch" ? null : error),
    );

  // Exposed so a caller (the test teardown) can close it before the database.
  app.locals.sessionStore = sessionStore;

  app.use(
    session({
      name: "zavlea.sid",
      secret:
        config.sessionSecret || "zavlea-dev-session-secret-change-me-please",
      resave: false,
      saveUninitialized: false,
      // Regular reads must not put an old cookie back after logout or switching.
      rolling: false,
      store: sessionStore,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: config.isProduction,
        maxAge: EIGHT_HOURS,
        path: "/",
      },
    }),
  );

  const limits = createRateLimits(config);
  app.use("/api/auth/login", limits.auth);
  app.use("/api/auth/register", limits.auth);
  app.use("/api", limits.general);

  app.use(csrfProtection(config.appOrigins));
  app.use(loadSession);

  app.use("/api", routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
