import type { NextRequest } from 'next/server';

// ===================== POST HANDLER CONTEXT =====================
// Everything the extracted POST case bodies share: the raw request (the auth
// helpers read PIN/host headers; 'register' reads the client IP) plus the
// session fields destructured from the POST body. Handler functions receive
// this ctx as their first parameter instead of closing over
// handlePostRequest's locals.
export interface HandlerContext {
  request: NextRequest;
  // clientId comes UNVALIDATED from the JSON body — `any` keeps the exact
  // pre-split type semantics of `const { clientId } = await request.json()`
  // (several case bodies call mobileClients.get(clientId) without a prior
  // truthiness guard, which only compiles against `any`).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  clientId: any;
  senderId: unknown;
}
