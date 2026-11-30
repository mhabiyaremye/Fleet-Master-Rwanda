"use strict";

const express = require("express");
const { login } = require("./auth.service.js");

const router = express.Router();

router.post("/login", async function (req, res) {
  res.set("Cache-Control", "no-store");

  try {
    const result = await login({
      email: req.body?.email,
      password: req.body?.password,
      deviceInfo: req.get("user-agent"),
    });

    return res.status(result.status).json(result.body);
  } catch {
    // Do not log submitted credentials, tokens, or raw database errors.
    console.error("Login failed: unexpected authentication error");

    return res.status(500).json({
      success: false,
      code: "LOGIN_FAILED",
      message: "Unable to complete login",
    });
  }
});

module.exports = router;