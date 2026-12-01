"use strict";

const bcrypt = require("bcryptjs");
const pool = require("../../config/database.js");

const IDENTITY_CONSTRAINTS = new Set([
  "users_email_key",
  "users_normalized_email_key",
  "users_employee_id_key",
]);

function invalidInput() {
  return {
    status: 400,
    body: { success: false, code: "INVALID_REGISTRATION_INPUT", message: "Invalid registration details" },
  };
}

function cleanField(value, maxBytes) {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value) || Buffer.byteLength(value, "utf8") > maxBytes) return null;
  return value.trim() || null;
}

async function registerAccount(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalidInput();

  const firstname = cleanField(input.firstname, 200);
  const lastname = cleanField(input.lastname, 200);
  const employeeId = cleanField(input.employeeId, 128);
  const email = cleanField(input.email, 254);
  const { gender, password } = input;

  if (!firstname || !lastname || !employeeId || !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !["Male", "Female"].includes(gender) ||
      typeof password !== "string" || password.length < 12 ||
      Buffer.byteLength(password, "utf8") > 72 || password.includes("\0")) {
    return invalidInput();
  }

  const hash = await bcrypt.hash(password, 12);
  try {
    // Database uniqueness is authoritative, including concurrent requests.
    // Public registration cannot supply a role or approval status.
    await pool.query(
      "INSERT INTO public.users (firstname, lastname, employee_id, gender, email, password, role, status) VALUES ($1, $2, $3, $4, $5, $6, NULL, 'pending')",
      [firstname, lastname, employeeId, gender, email, hash],
    );
  } catch (error) {
    if (error?.code === "23505" && IDENTITY_CONSTRAINTS.has(error.constraint)) {
      return {
        status: 409,
        body: { success: false, code: "REGISTRATION_CONFLICT", message: "Unable to create account with these details" },
      };
    }
    throw error;
  }
  return { status: 201, body: { success: true, message: "User added" } };
}

module.exports = { registerAccount };
