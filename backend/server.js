const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const dotenv = require("dotenv");

// Load environment variables
dotenv.config();

const connectDB = require("./config/db");
const setupSocketHandlers = require("./socket/socketHandler");
const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const responderRoutes = require("./routes/responderRoutes");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";

// Middlewares
app.use(
  cors({
    origin: [CLIENT_URL, "http://localhost:5173", "http://127.0.0.1:5173"],
    credentials: true
  })
);
app.use(express.json());

// Setup Socket.IO Server
const io = new Server(server, {
  cors: {
    origin: [CLIENT_URL, "http://localhost:5173", "http://127.0.0.1:5173"],
    methods: ["GET", "POST", "PATCH"]
  }
});

// Attach socket handlers for real-time events
setupSocketHandlers(io);

// Make io accessible in requests if needed
app.use((req, res, next) => {
  req.io = io;
  next();
});

// REST API Routes
app.get("/api/status", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Smart Emergency Response System - Central Server is Running!",
    status: "Active",
    modules: {
      auth: "JWT & Role-Based Access",
      realtime: "Socket.IO Active",
      admin: "KPIs & Heatmap Layer Ready"
    }
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/responder", responderRoutes);

// Global Error Handler
app.use((err, req, res, next) => {
  console.error("Server Error:", err.stack);
  res.status(500).json({
    success: false,
    message: "Internal Server Error",
    error: err.message
  });
});

// Start Server & Connect MongoDB
const startServer = async () => {
  try {
    if (process.env.MONGO_URI) {
      await connectDB();
    } else {
      console.warn("⚠️ MONGO_URI not set in .env. Running without active DB connection.");
    }

    server.listen(PORT, () => {
      console.log(`\n==================================================`);
      console.log(`🚑 SMART RESCUE CENTRAL CORE (Member 3)`);
      console.log(`📡 Server running on http://localhost:${PORT}`);
      console.log(`⚡ Socket.IO listening for real-time SOS & GPS`);
      console.log(`🔒 JWT Auth APIs mounted on /api/auth`);
      console.log(`📊 Admin Control APIs mounted on /api/admin`);
      console.log(`==================================================\n`);
    });
  } catch (err) {
    console.error("Failed to start server:", err);
  }
};

startServer();
