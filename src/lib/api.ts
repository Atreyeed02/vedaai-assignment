import axios from "axios";

// The backend's address, without /api. The socket uses it too.
export const BACKEND_URL = (
  process.env.NEXT_PUBLIC_API_URL || "https://vedaai-assignment-1.onrender.com"
).replace(/\/(api\/?)?$/, "");

export const api = axios.create({
  baseURL: `${BACKEND_URL}/api`,
});
