import axios from "axios";

// The backend's address, without /api. The socket uses it too.
// Without NEXT_PUBLIC_API_URL, development must not use up the live one's quota.
const DEFAULT_URL =
  process.env.NODE_ENV === "development"
    ? "http://localhost:5000"
    : "https://vedaai-assignment-1.onrender.com";

export const BACKEND_URL = (process.env.NEXT_PUBLIC_API_URL || DEFAULT_URL).replace(/\/(api\/?)?$/, "");

export const api = axios.create({
  baseURL: `${BACKEND_URL}/api`,
});
