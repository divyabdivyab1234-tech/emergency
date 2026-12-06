const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const dotenv = require("dotenv");
const connectDB = require("./config/db");
const { isSimulationModeEnabled } = require("./utils/demoWorkflow");
const setupSocketHandlers = require("./socket/socketHandler");
const hospitalRoutes = require("./routes/hospitalRoutes");
const ambulanceRoutes = require("./routes/ambulanceRoutes");
const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const responderRoutes = require("./routes/responderRoutes");
const emergencyRoutes = require("./routes/emergencyRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const policeRoutes = require("./routes/policeRoutes");
const routingRoutes = require("./routes/routingRoutes");

dotenv.config();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";
const allowedOrigins = [
  ...new Set([
    ...CLIENT_URL.split(",").map((origin) => origin.trim()).filter(Boolean),
    "http://localhost:5173",
    "http://127.0.0.1:5173"
  ])
];

const app = express();
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true
  })
);
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true
  }
});

app.set("io", io);
app.use((req, res, next) => {
  req.io = io;
  next();
});

setupSocketHandlers(io);

app.get("/api/status", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Smart Emergency Response System - Central Server is Running!",
    status: "Active",
    simulationMode: isSimulationModeEnabled(),
    modules: {
      auth: "JWT & Role-Based Access",
      realtime: "Socket.IO Active",
      admin: "KPIs & Heatmap Layer Ready",
      emergencies: "SOS Reporting & Triage Active"
    }
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/responder", responderRoutes);
app.use("/api/hospitals", hospitalRoutes);
app.use("/api/ambulance", ambulanceRoutes);
app.use("/api/emergencies", emergencyRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/police", policeRoutes);
app.use("/api/routing", routingRoutes);

app.use((err, req, res, next) => {
  console.error("Server Error:", err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    success: false,
    message: status === 400 ? "Invalid request payload" : "Internal Server Error"
  });
});

const startServer = async () => {
  if (process.env.MONGO_URI) {
    await connectDB();
  } else {
    console.warn(
      "MONGO_URI not set. Starting without MongoDB; database-backed APIs will be unavailable."
    );
  }

  await new Promise((resolve, reject) => {
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };

    server.once("listening", onListening);
    server.once("error", onError);
    server.listen(PORT);
  });

  const address = server.address();
  const listeningPort = address && typeof address === "object" ? address.port : PORT;
  console.log(`Smart Emergency Response server listening on port ${listeningPort}`);
  console.log("Socket.IO is ready for real-time emergency updates.");
  return server;
};

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Failed to start server:", error);
    process.exitCode = 1;
  });
}

module.exports = { app, io, server, startServer };
