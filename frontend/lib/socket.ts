import { io, type Socket } from "socket.io-client";
import { API_URL, getAuthToken, hasValidSession, revalidateCurrentSession } from "./apis";

/**
 * Opens a socket authenticated with the current session token (read again on every
 * reconnect, so a refreshed token is picked up). The server closes connections when access
 * changes, e.g. after a password change; the socket then reconnects with the current session,
 * which fails on its own if that session is no longer valid.
 */
export function openSocket(): Socket {
  const socket = io(API_URL, {
    auth: (cb) => cb({ token: getAuthToken() }),
  });
  socket.on("disconnect", (reason) => {
    if (reason === "io server disconnect" && hasValidSession()) {
      void revalidateCurrentSession().then(() => {
        setTimeout(() => {
          if (!socket.connected && hasValidSession()) socket.connect();
        }, 1000);
      });
    }
  });
  return socket;
}
