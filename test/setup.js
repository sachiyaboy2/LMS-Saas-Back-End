import { expect } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import express from "express";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createStorage } from "../src/services/storage.js";
import { readConfig } from "../src/config/index.js";

const app = createApp({ config: readConfig(), storage: createStorage({ config: readConfig(), rootDir: process.cwd() }) });

beforeAll(async () => {
  await app.init();
});
afterAll(async () => {
  // 0. Stop sessions first: this is where the active browser session is.
  await new Promise((resolve) => {
    const server = app.locals.httpServer;
    if (server && server.listening) server.close();
    const timer = setInterval(() => {
      if (!app.locals.httpServer?.listening) { clearInterval(timer); resolve(); }
    }, 50);
    setTimeout(() => resolve(), 5000).unref();
  });
  // 1. Close the session-store client first.
  await mongoose.connection.client
    ?.close?.()
    .catch(() => {});
  // 2. Gracefully close the app-level connection.
  await mongoose.disconnect().catch(() => {});
  // 3. Close MongoDB Memory Server.
  await new Promise((resolve) => {
    if (!global.__mongo) return resolve();
    global.__mongo.stop().catch(() => resolve());
    setTimeout(resolve, 500);
  });
  delete global.__mongo;
});

beforeEach(async () => {
  if (!global.__mongo) {
    global.__mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = global.__mongo.getUri();
  }
  await mongoose.connect(global.__mongo.getUri());
});

afterEach(async () => {
  await mongoose.connection.client?.close?.catch?.(() => {});
  await mongoose.disconnect().catch(() => {});
  if (app.locals.httpServer && app.locals.httpServer.listening) {
    await new Promise((resolve) => app.locals.httpServer.close(() => resolve()));
  }
});
