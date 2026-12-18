
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const backendTarget = "http://localhost:3000";

const apiRoutes = [
  "/api/tenant",
  "/login",
  "/logout",
  "/auth/me",
  "/register",
  "/accounts",
  "/get-rejected-users",
  "/approval",
  "/rejected",
  "/deactivated",
  "/reactivate",
  "/get-pending-users",
  "/get-all-users",
  "/get-deactivated-users",
  "/vehicles",
  "/fuel-planning",
];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    proxy: Object.fromEntries(
      apiRoutes.map((route) => [route, backendTarget]),
    ),
  },
});
