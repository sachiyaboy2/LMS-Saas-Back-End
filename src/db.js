import mongoose from "mongoose";
import dns from "node:dns";
dns.setServers(["1.1.1.1", "8.8.8.8"]);

mongoose.set("strictQuery", true);

/** Connect once. Tests pass their own disposable URI. */
export async function connectDb(uri) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: true,
  });

  return mongoose.connection;
}

export function dbState() {
  const states = ["disconnected", "connected", "connecting", "disconnecting"];
  return states[mongoose.connection.readyState] || "unknown";
}

export function isDbReady() {
  return mongoose.connection.readyState === 1;
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export default { connectDb, disconnectDb, dbState, isDbReady };
