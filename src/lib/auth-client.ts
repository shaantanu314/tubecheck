import { createAuthClient } from "better-auth/react";

/** Browser client for Better Auth. It only talks to this site's /api/auth routes and holds no secrets. */
export const authClient = createAuthClient();
