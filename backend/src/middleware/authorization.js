"use strict";
const { authorizeRoles } = require("./authentication.js");
const authorizeAdmin = authorizeRoles("admin");
module.exports = { authorizeAdmin };
