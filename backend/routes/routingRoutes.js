const express = require("express");
const { getRouteWithEta } = require("../services/routingService");

const router = express.Router();

router.get("/route", async (req, res) => {
  try {
    const { fromLat, fromLng, toLat, toLng } = req.query;
    const route = await getRouteWithEta(fromLat, fromLng, toLat, toLng);
    return res.status(200).json({
      success: true,
      route
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message || "Valid coordinates are required."
    });
  }
});

module.exports = router;
