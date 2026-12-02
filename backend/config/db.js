const mongoose = require("mongoose");

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(
      process.env.MONGO_URI || "mongodb://127.0.0.1:27017/smart_rescue"
    );
    console.log(`✅ MongoDB Connected Successfully: ${conn.connection.host}`);
  } catch (error) {
    console.error("❌ MongoDB Connection Failed:", error.message);
    console.log("👉 Make sure your MongoDB service is running (or update MONGO_URI in backend/.env with your MongoDB Atlas connection string).");
    throw error;
  }
};

module.exports = connectDB;
