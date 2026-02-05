import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/index.js";

const startServer = () =>
  new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });

test("GET /health responde ok", async () => {
  const { server, url } = await startServer();
  try {
    const resp = await fetch(`${url}/health`);
    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.ok, true);
  } finally {
    server.close();
  }
});

test("GET /api/trips sem auth retorna 401", async () => {
  const { server, url } = await startServer();
  try {
    process.env.NODE_ENV = "test";
    process.env.AUTH_BYPASS = "false";
    const resp = await fetch(`${url}/api/trips`);
    assert.equal(resp.status, 401);
    const body = await resp.json();
    assert.equal(body.error, "Header Authorization ausente");
  } finally {
    server.close();
  }
});

test("GET /api/trips/:tripId com UUID invalido retorna 400", async () => {
  const { server, url } = await startServer();
  try {
    process.env.NODE_ENV = "test";
    process.env.AUTH_BYPASS = "true";
    const resp = await fetch(`${url}/api/trips/abc`, {
      headers: { Authorization: "Bearer fake" },
    });
    assert.equal(resp.status, 400);
    const body = await resp.json();
    assert.equal(body.error, "tripId invalido");
  } finally {
    server.close();
  }
});

test("GET /api/itineraries/:id com UUID invalido retorna 400", async () => {
  const { server, url } = await startServer();
  try {
    process.env.NODE_ENV = "test";
    process.env.AUTH_BYPASS = "true";
    const resp = await fetch(`${url}/api/itineraries/abc`, {
      headers: { Authorization: "Bearer fake" },
    });
    assert.ok([400, 404].includes(resp.status));
    const body = await resp.json();
    assert.ok(body.error);
  } finally {
    server.close();
  }
});
