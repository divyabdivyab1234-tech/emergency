
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const hospitalRoutes = require("./routes/hospitalRoutes");
const ambulanceRoutes = require("./routes/ambulanceRoutes");
const connectDB = require("./config/db");
const http = require("http");
const { Server } = require("socket.io");

dotenv.config();

const app = express();
app.use(cors({
    origin: "http://localhost:5173"
}));

app.use(express.json());

app.use("/api/hospitals", hospitalRoutes);
app.use("/api/ambulance", ambulanceRoutes);
console.log("Hospital routes loaded");

const PORT = process.env.PORT || 5000;
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: ["http://localhost:5173", "http://127.0.0.1:5173"],
    methods: ["GET", "POST", "PUT"]
  }
});
app.set("io", io);

io.on("connection", (socket) => {
  socket.on("ambulance:join", ({ requestId }) => {
    if (typeof requestId === "string" && requestId.trim()) {
      socket.join(requestId.trim());
    }
  });

  socket.on("ambulance:leave", ({ requestId }) => {
    if (typeof requestId === "string" && requestId.trim()) {
      socket.leave(requestId.trim());
    }
  });
});

// Connect to MongoDB and start server
const startServer = async () => {

    await connectDB();

    app.get("/api/status", (req, res) => {
        res.status(200).json({
            success: true,
            message: "Smart Emergency Response System is running!",
            status: "Active"
        });
    });

    httpServer.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });

};

startServer();
